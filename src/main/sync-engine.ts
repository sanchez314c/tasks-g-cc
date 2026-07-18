/**
 * src/main/sync-engine.ts
 *
 * State machine managing push/pull sync cycles. Owns op-queue drain
 * algorithm, pull reconciliation with cursor management, uncertain-CREATE
 * recovery, quota-aware adaptive polling, degraded backoff, and offline
 * detection. Emits all sync-related events via EventBus.
 */

import type Database from 'better-sqlite3';
import { TaskDeckError } from '../shared/ipc-types.js';
import type { GoogleTask, GoogleTaskList, PendingOp, SyncStatus, TaskList } from '../shared/ipc-types.js';
import type { AuthManager } from './auth.js';
import type { EventBus } from './event-bus.js';
import {
  AuthError,
  ConflictError,
  PermanentError,
  RateLimitError,
  StaleCursorError,
  TransientError,
} from './google-tasks-client.js';
import type { GoogleTasksClient } from './google-tasks-client.js';
import type * as repo from './repository.js';

// ─── Sync Error Classes ─────────────────────────────────────────────────────

export class OpQuarantinedError extends TaskDeckError {
  constructor(opId: string, reason: string) {
    super(`Operation ${opId} quarantined: ${reason}`, 'OP_QUARANTINED', false);
    this.name = 'OpQuarantinedError';
  }
}

// ─── Types ──────────────────────────────────────────────────────────────────

export type SyncState = 'idle' | 'pushing' | 'pulling';

// ─── Constants ──────────────────────────────────────────────────────────────

const DEFAULT_POLL_FOCUSED_MS = 30_000;
const DEFAULT_POLL_UNFOCUSED_MS = 300_000;
const MAX_BACKOFF_MS = 300_000;
const OFFLINE_THRESHOLD = 3;

// ─── SyncEngine ─────────────────────────────────────────────────────────────

export class SyncEngine {
  private readonly client: GoogleTasksClient;
  private readonly repo: typeof repo;
  private readonly db: Database.Database;
  private readonly bus: EventBus;
  private readonly authManager: AuthManager;

  // State machine
  private state: SyncState = 'idle';
  private _isOffline = false;
  private _lastSync: string | null = null;
  private _lastError: string | null = null;
  private consecutiveFailures = 0;
  private _isRunning = false;

  // Timer
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private focused = true;

  // Cycle management
  private cyclePromise: Promise<void> | null = null;
  private rerunRequested = false;

  // List selection
  private selectedListId: string | null = null;
  private roundRobinIndex = 0;

  constructor(
    client: GoogleTasksClient,
    repository: typeof repo,
    db: Database.Database,
    bus: EventBus,
    authManager: AuthManager,
  ) {
    this.client = client;
    this.repo = repository;
    this.db = db;
    this.bus = bus;
    this.authManager = authManager;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────

  start(): void {
    if (this._isRunning) return;
    this._isRunning = true;
    this.consecutiveFailures = 0;
    this._isOffline = false;
    this._lastError = null;
    this.emitStatus();
    this.pollTimer = setTimeout(() => {
      void this.runCycleGuarded();
    }, 0);
  }

  async stop(): Promise<void> {
    this._isRunning = false;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.cyclePromise !== null) {
      await this.cyclePromise;
    }
    this.setState('idle');
    this.emitStatus();
  }

  isRunning(): boolean {
    return this._isRunning;
  }

  // ── Manual Triggers ───────────────────────────────────────────────

  async syncNow(): Promise<void> {
    // DR-23: exactly one cycle in flight
    if (this.cyclePromise !== null) {
      this.rerunRequested = true;
      await this.cyclePromise;
      // cyclePromise may have been reassigned during the prior await
      await this.cyclePromise;
      return;
    }

    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }

    await this.runCycleGuarded();
  }

  // ── State ─────────────────────────────────────────────────────────

  getStatus(): SyncStatus {
    return {
      state: this.state,
      isOffline: this._isOffline,
      lastSync: this._lastSync,
      lastError: this._lastError,
      pendingCount: this.repo.getPendingOpCount(this.db),
    };
  }

  // ── Startup Recovery ──────────────────────────────────────────────

  async reconcileUncertainCreates(): Promise<void> {
    const uncertainOps = this.repo.getUncertainCreates(this.db);

    for (const op of uncertainOps) {
      try {
        if (op.entityType === 'task') {
          await this.reconcileUncertainTaskCreate(op);
        } else {
          await this.reconcileUncertainTaskListCreate(op);
        }
      } catch {
        // Network error: leave as uncertain, retry next time
        continue;
      }
    }
  }

  // ── Selected List ─────────────────────────────────────────────────

  setSelectedList(listId: string | null): void {
    this.selectedListId = listId;
  }

  // ── Focus (adaptive polling) ──────────────────────────────────────

  setFocused(isFocused: boolean): void {
    this.focused = isFocused;
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Cycle Management
  // ═══════════════════════════════════════════════════════════════════

  private async runCycleGuarded(): Promise<void> {
    if (this.cyclePromise !== null) {
      this.rerunRequested = true;
      return;
    }

    do {
      this.rerunRequested = false;
      this.cyclePromise = this.runCycle();
      try {
        await this.cyclePromise;
      } finally {
        this.cyclePromise = null;
      }
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutations occur across await boundaries
    } while (this.rerunRequested && this._isRunning);

    if (this._isRunning) {
      this.scheduleNext();
    }
  }

  private async runCycle(): Promise<void> {
    try {
      // Push phase
      this.setState('pushing');
      await this.pushDrain();

      // Pull phase
      this.setState('pulling');
      await this.pullCycle();

      // Success: reset failures
      this.consecutiveFailures = 0;
      this._isOffline = false;
      this._lastError = null;
      this._lastSync = new Date().toISOString();
    } catch (err: unknown) {
      if (err instanceof AuthError) {
        this.authManager.markRevoked();
        this._isRunning = false;
        if (this.pollTimer !== null) {
          clearTimeout(this.pollTimer);
          this.pollTimer = null;
        }
        this._lastError = 'Authentication failed';
      } else {
        this.consecutiveFailures++;
        this._isOffline = this.consecutiveFailures >= OFFLINE_THRESHOLD;
        this._lastError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      this.setState('idle');
      this.emitStatus();
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Push Drain
  // ═══════════════════════════════════════════════════════════════════

  private async pushDrain(): Promise<void> {
    const changedListIds = new Set<string>();
    const skippedOpIds = new Set<string>(); // DR-05(a): track deferred ops

    for (;;) {
      const op = this.repo.getNextPendingOp(this.db, skippedOpIds);
      if (op === undefined) break; // queue drained

      // DR-05(b): Defer non-CREATE ops with unresolved google_ids
      if (op.opType !== 'CREATE') {
        if (
          this.entityGoogleIdIsNull(op.entityType, op.entityId) ||
          this.payloadReferencesNullGoogleId(op)
        ) {
          skippedOpIds.add(op.id);
          continue;
        }
      }

      // Record sent_rev for rebase guard
      const sentRev = this.getEntityLocalRev(op.entityType, op.entityId);
      this.repo.markOpInFlight(this.db, op.id, sentRev);

      try {
        const response = await this.executeOp(op);

        // sent_rev rebase guard: check if entity was edited during flight
        if (response !== undefined) {
          const currentRev = this.getEntityLocalRev(op.entityType, op.entityId);
          if (currentRev === sentRev) {
            this.repo.applyFullServerResponse(this.db, op, response);
          } else {
            this.repo.applyPartialServerResponse(this.db, op, response);
          }
        }

        this.repo.markOpDone(this.db, op.id);
        changedListIds.add(op.listId ?? op.entityId);
      } catch (err: unknown) {
        if (err instanceof AuthError) {
          this.repo.markOpPending(this.db, op.id);
          this.authManager.markRevoked();
          throw err; // abort drain entirely
        }

        if (err instanceof RateLimitError) {
          // Honor Retry-After if provided; otherwise use standard backoff
          const nextAttempt = this.computeNextAttempt(
            op.attempts,
            err.retryAfter ?? undefined,
          );
          this.repo.markOpFailed(this.db, op.id, err.message, nextAttempt);
          break; // stop drain, resume next cycle
        }

        if (err instanceof ConflictError) {
          try {
            await this.handleConflict(op, changedListIds);
          } catch (conflictErr: unknown) {
            if (conflictErr instanceof AuthError) {
              this.repo.markOpPending(this.db, op.id);
              throw conflictErr;
            }
            this.repo.markOpQuarantined(this.db, op.id, 'Conflict resolution failed');
          }
          continue;
        }

        if (err instanceof PermanentError) {
          if (
            (op.opType === 'DELETE' || op.opType === 'CLEAR_COMPLETED') &&
            err.status === 404
          ) {
            this.repo.markOpDone(this.db, op.id); // converged
          } else {
            this.repo.markOpQuarantined(this.db, op.id, err.message);
          }
          continue;
        }

        if (err instanceof TransientError) {
          this.repo.markOpFailed(
            this.db,
            op.id,
            err.message,
            this.computeNextAttempt(op.attempts),
          );
          this.consecutiveFailures++;
          break; // stop drain
        }

        // DR-09: catch-all for untyped failures
        this.repo.markOpPending(this.db, op.id);
        this.consecutiveFailures++;
        break;
      }
    }

    if (changedListIds.size > 0) {
      this.bus.emit('sync:changed', { listIds: [...changedListIds] });
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Execute Op
  // ═══════════════════════════════════════════════════════════════════

  private async executeOp(op: PendingOp): Promise<GoogleTask | GoogleTaskList | undefined> {
    const payload = JSON.parse(op.payload) as Record<string, unknown>;

    switch (op.opType) {
      case 'CREATE':
        return this.executeCreate(op, payload);
      case 'UPDATE':
        return this.executeUpdate(op, payload);
      case 'DELETE':
        return this.executeDelete(op);
      case 'MOVE':
        return this.executeMove(op, payload);
      case 'COMPLETE':
        return this.executeComplete(op, payload);
      case 'UNCOMPLETE':
        return this.executeUncomplete(op);
      case 'CLEAR_COMPLETED':
        return this.executeClearCompleted(op);
      default: {
        const _exhaustive: never = op.opType;
        throw new Error(`Unknown op type: ${String(_exhaustive)}`);
      }
    }
  }

  private async executeCreate(
    op: PendingOp,
    payload: Record<string, unknown>,
  ): Promise<GoogleTask | GoogleTaskList> {
    if (op.entityType === 'task') {
      const list = op.listId !== null
        ? this.repo.getTaskListById(this.db, op.listId)
        : undefined;
      if (list?.googleId == null) {
        throw new PermanentError(400, {}, 'List google_id unavailable for task CREATE');
      }

      const taskPayload: { title: string; notes?: string; due?: string; parent?: string } = {
        title: payload.title as string,
      };
      if (typeof payload.notes === 'string') taskPayload.notes = payload.notes;
      if (typeof payload.due === 'string') taskPayload.due = payload.due;
      if (typeof payload.parent === 'string') {
        const parentTask = this.repo.getTaskById(this.db, payload.parent);
        if (parentTask?.googleId != null) taskPayload.parent = parentTask.googleId;
      }

      const response = await this.client.createTask(list.googleId, taskPayload);
      this.repo.mapGoogleId(this.db, 'task', op.entityId, response.id);
      return response;
    }

    // Tasklist CREATE
    const response = await this.client.createTaskList(payload.title as string);
    this.repo.mapGoogleId(this.db, 'tasklist', op.entityId, response.id);
    return response;
  }

  private async executeUpdate(
    op: PendingOp,
    payload: Record<string, unknown>,
  ): Promise<GoogleTask | GoogleTaskList> {
    if (op.entityType === 'task') {
      const task = this.repo.getTaskById(this.db, op.entityId);
      const list = op.listId !== null
        ? this.repo.getTaskListById(this.db, op.listId)
        : undefined;
      if (task?.googleId == null || list?.googleId == null || task.etag == null) {
        throw new PermanentError(400, {}, 'Missing identifiers for task UPDATE');
      }

      const fields: Partial<Pick<GoogleTask, 'title' | 'notes' | 'status' | 'due' | 'completed'>> = {};
      if (typeof payload.title === 'string') fields.title = payload.title;
      if (typeof payload.notes === 'string') fields.notes = payload.notes;
      if (typeof payload.status === 'string') {
        fields.status = payload.status as 'needsAction' | 'completed';
      }
      if (typeof payload.due === 'string') fields.due = payload.due;
      if (typeof payload.completed === 'string') fields.completed = payload.completed;

      return await this.client.updateTask(list.googleId, task.googleId, fields, task.etag);
    }

    // Tasklist UPDATE
    const tl = this.repo.getTaskListById(this.db, op.entityId);
    if (tl?.googleId == null || tl.etag == null) {
      throw new PermanentError(400, {}, 'Missing identifiers for tasklist UPDATE');
    }
    return await this.client.updateTaskList(tl.googleId, payload.title as string, tl.etag);
  }

  private async executeDelete(op: PendingOp): Promise<undefined> {
    if (op.entityType === 'task') {
      const task = this.repo.getTaskById(this.db, op.entityId);
      const list = op.listId !== null
        ? this.repo.getTaskListById(this.db, op.listId)
        : undefined;
      if (task?.googleId == null || list?.googleId == null) return undefined; // never synced
      await this.client.deleteTask(list.googleId, task.googleId);
    } else {
      const tl = this.repo.getTaskListById(this.db, op.entityId);
      if (tl?.googleId == null) return undefined;
      await this.client.deleteTaskList(tl.googleId);
    }
    return undefined;
  }

  private async executeMove(
    op: PendingOp,
    payload: Record<string, unknown>,
  ): Promise<GoogleTask> {
    const task = this.repo.getTaskById(this.db, op.entityId);
    const list = op.listId !== null
      ? this.repo.getTaskListById(this.db, op.listId)
      : undefined;
    if (task?.googleId == null || list?.googleId == null) {
      throw new PermanentError(400, {}, 'Missing identifiers for MOVE');
    }

    const moveOpts: { parent?: string; previous?: string } = {};
    if (typeof payload.parent === 'string') {
      const parentTask = this.repo.getTaskById(this.db, payload.parent);
      if (parentTask?.googleId != null) moveOpts.parent = parentTask.googleId;
    }
    if (typeof payload.previous === 'string') {
      const prevTask = this.repo.getTaskById(this.db, payload.previous);
      if (prevTask?.googleId != null) moveOpts.previous = prevTask.googleId;
    }

    return await this.client.moveTask(list.googleId, task.googleId, moveOpts);
  }

  private async executeComplete(
    op: PendingOp,
    payload: Record<string, unknown>,
  ): Promise<GoogleTask> {
    const task = this.repo.getTaskById(this.db, op.entityId);
    const list = op.listId !== null
      ? this.repo.getTaskListById(this.db, op.listId)
      : undefined;
    if (task?.googleId == null || list?.googleId == null || task.etag == null) {
      throw new PermanentError(400, {}, 'Missing identifiers for COMPLETE');
    }

    const fields: Partial<Pick<GoogleTask, 'status' | 'completed'>> = {
      status: 'completed',
    };
    if (typeof payload.completed === 'string') fields.completed = payload.completed;

    return await this.client.updateTask(list.googleId, task.googleId, fields, task.etag);
  }

  private async executeUncomplete(op: PendingOp): Promise<GoogleTask> {
    const task = this.repo.getTaskById(this.db, op.entityId);
    const list = op.listId !== null
      ? this.repo.getTaskListById(this.db, op.listId)
      : undefined;
    if (task?.googleId == null || list?.googleId == null || task.etag == null) {
      throw new PermanentError(400, {}, 'Missing identifiers for UNCOMPLETE');
    }

    return await this.client.updateTask(
      list.googleId,
      task.googleId,
      { status: 'needsAction' },
      task.etag,
    );
  }

  private async executeClearCompleted(op: PendingOp): Promise<undefined> {
    const tl = this.repo.getTaskListById(this.db, op.entityId);
    if (tl?.googleId == null) {
      throw new PermanentError(400, {}, 'Missing google_id for CLEAR_COMPLETED');
    }
    await this.client.clearCompletedTasks(tl.googleId);
    return undefined;
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Conflict Handling (412)
  // ═══════════════════════════════════════════════════════════════════

  private async handleConflict(op: PendingOp, changedListIds: Set<string>): Promise<void> {
    if (op.entityType === 'task' && op.listId !== null) {
      const list = this.repo.getTaskListById(this.db, op.listId);
      const task = this.repo.getTaskById(this.db, op.entityId);
      if (task != null && list?.googleId != null && task.googleId != null) {
        const serverVersion = await this.client.getTask(list.googleId, task.googleId);
        this.repo.overwriteLocalWithServer(this.db, op.entityId, serverVersion);
        const conflict = this.repo.recordConflict(
          this.db,
          op.entityId,
          op.listId,
          task,
          serverVersion,
        );
        this.repo.markOpDone(this.db, op.id);
        this.bus.emit('sync:conflict', conflict);
        changedListIds.add(op.listId);
        return;
      }
    }

    // Tasklist 412 or missing data: discard op, let pull catch up
    this.repo.markOpDone(this.db, op.id);
    changedListIds.add(op.listId ?? op.entityId);
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Pull Cycle
  // ═══════════════════════════════════════════════════════════════════

  private async pullCycle(): Promise<void> {
    const changedListIds = new Set<string>();

    // STEP 0: List refresh (DR-03)
    const serverListsResponse = await this.client.listTaskLists();
    const serverLists = serverListsResponse.items ?? [];
    const serverListGoogleIds = new Set<string>();

    for (const serverList of serverLists) {
      this.repo.upsertTaskListFromServer(this.db, serverList);
      serverListGoogleIds.add(serverList.id);
    }

    // Remove stale tasklists
    const localLists = this.repo.getAllTaskLists(this.db);
    for (const local of localLists) {
      if (
        local.googleId !== null &&
        !serverListGoogleIds.has(local.googleId) &&
        !this.repo.hasPendingOps(this.db, local.id)
      ) {
        this.repo.hardDeleteTaskList(this.db, local.id);
      }
    }

    // Select lists for this cycle
    const allLists = this.repo.getAllTaskLists(this.db);
    const listsToPull = this.selectListsForCycle(allLists);

    for (const list of listsToPull) {
      if (list.googleId === null) continue;

      try {
        const cursor = this.repo.getSyncCursor(this.db, list.id);
        const isFullSync = cursor === undefined || cursor.fullSync;

        if (isFullSync) {
          await this.pullFullSync(list.id, list.googleId);
        } else {
          await this.pullIncremental(list.id, list.googleId, cursor.updatedMin);
        }

        changedListIds.add(list.id);
      } catch (err: unknown) {
        if (err instanceof StaleCursorError) {
          this.repo.markFullSync(this.db, list.id);
          continue; // full resync next cycle
        }
        if (err instanceof AuthError) {
          throw err; // abort pull entirely
        }
        throw err; // propagate other errors
      }
    }

    if (changedListIds.size > 0) {
      this.bus.emit('sync:changed', { listIds: [...changedListIds] });
    }
  }

  private async pullFullSync(listId: string, listGoogleId: string): Promise<void> {
    const allServerTasks = await this.drainTaskPages(listGoogleId, true, true);

    const serverGoogleIds = new Set<string>();
    for (const serverTask of allServerTasks) {
      this.repo.upsertTaskFromServer(this.db, listId, serverTask);
      serverGoogleIds.add(serverTask.id);
    }

    this.repo.removeStaleEntities(this.db, listId, serverGoogleIds);

    // Advance cursor
    if (allServerTasks.length > 0) {
      let maxUpdated = '';
      for (const t of allServerTasks) {
        if (t.updated > maxUpdated) maxUpdated = t.updated;
      }
      this.repo.upsertSyncCursor(this.db, listId, maxUpdated, false);
    } else {
      this.repo.upsertSyncCursor(this.db, listId, new Date().toISOString(), false);
    }
  }

  private async pullIncremental(
    listId: string,
    listGoogleId: string,
    updatedMin: string,
  ): Promise<void> {
    const updatedTasks = await this.drainTaskPages(
      listGoogleId,
      true,
      true,
      updatedMin,
    );

    const appliedUpdates: string[] = [];

    for (const serverTask of updatedTasks) {
      const localTask = this.repo.getTaskByGoogleId(this.db, serverTask.id);
      if (localTask && this.repo.hasPendingOps(this.db, localTask.id)) {
        continue; // skip dirty entities
      }

      this.repo.upsertTaskFromServer(this.db, listId, serverTask);
      appliedUpdates.push(serverTask.updated);
    }

    if (appliedUpdates.length > 0) {
      let maxApplied = '';
      for (const u of appliedUpdates) {
        if (u > maxApplied) maxApplied = u;
      }
      this.repo.upsertSyncCursor(this.db, listId, maxApplied, false);
    }
  }

  private async drainTaskPages(
    listGoogleId: string,
    showDeleted: boolean,
    showHidden: boolean,
    updatedMin?: string,
  ): Promise<GoogleTask[]> {
    const allTasks: GoogleTask[] = [];
    let pageToken: string | undefined;

    do {
      const opts: {
        showDeleted: boolean;
        showHidden: boolean;
        maxResults: number;
        updatedMin?: string;
        pageToken?: string;
      } = {
        showDeleted,
        showHidden,
        maxResults: 100,
      };
      if (updatedMin !== undefined) opts.updatedMin = updatedMin;
      if (pageToken !== undefined) opts.pageToken = pageToken;

      const page = await this.client.listTasks(listGoogleId, opts);
      if (page.items) allTasks.push(...page.items);
      pageToken = page.nextPageToken;
    } while (pageToken != null);

    return allTasks;
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Uncertain CREATE Reconciliation
  // ═══════════════════════════════════════════════════════════════════

  private async reconcileUncertainTaskCreate(op: PendingOp): Promise<void> {
    const listGoogleId = this.resolveListGoogleId(op);
    if (listGoogleId === null) return;

    const payload = JSON.parse(op.payload) as Record<string, unknown>;

    const serverResp = await this.client.listTasks(listGoogleId, {
      showDeleted: false,
      showHidden: false,
    });
    const serverTasks = serverResp.items ?? [];
    const candidates = serverTasks.filter(
      (t) =>
        t.title === payload.title &&
        (t.notes ?? '') === ((payload.notes as string | undefined) ?? ''),
    );

    if (candidates.length === 1) {
      const match = candidates[0];
      if (match === undefined) return; // length === 1 guarantees this
      this.repo.mapGoogleId(this.db, 'task', op.entityId, match.id);
      this.repo.applyServerFields(this.db, op.entityId, match);
      this.repo.markOpDone(this.db, op.id);
    } else if (candidates.length === 0) {
      this.repo.resetOpToPending(this.db, op.id);
    } else {
      this.repo.markOpQuarantined(
        this.db,
        op.id,
        'Multiple server matches for uncertain CREATE',
      );
    }
  }

  private async reconcileUncertainTaskListCreate(op: PendingOp): Promise<void> {
    const payload = JSON.parse(op.payload) as Record<string, unknown>;

    const serverResp = await this.client.listTaskLists();
    const serverLists = serverResp.items ?? [];
    const candidates = serverLists.filter((l) => l.title === payload.title);

    if (candidates.length === 1) {
      const match = candidates[0];
      if (match === undefined) return; // length === 1 guarantees this
      this.repo.mapGoogleId(this.db, 'tasklist', op.entityId, match.id);
      this.db
        .prepare(
          `UPDATE tasklists SET etag = ?, updated = ?,
           modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`,
        )
        .run(match.etag, match.updated, op.entityId);
      this.repo.markOpDone(this.db, op.id);
    } else if (candidates.length === 0) {
      this.repo.resetOpToPending(this.db, op.id);
    } else {
      this.repo.markOpQuarantined(
        this.db,
        op.id,
        'Multiple server matches for uncertain tasklist CREATE',
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // Internal: Helpers
  // ═══════════════════════════════════════════════════════════════════

  private getEntityLocalRev(
    entityType: 'task' | 'tasklist',
    entityId: string,
  ): number {
    const table = entityType === 'task' ? 'tasks' : 'tasklists';
    const row = this.db
      .prepare(`SELECT local_rev FROM ${table} WHERE id = ?`)
      .get(entityId) as { local_rev: number } | undefined;
    return row?.local_rev ?? 0;
  }

  private entityGoogleIdIsNull(
    entityType: 'task' | 'tasklist',
    entityId: string,
  ): boolean {
    if (entityType === 'task') {
      const task = this.repo.getTaskById(this.db, entityId);
      return task?.googleId == null;
    }
    const list = this.repo.getTaskListById(this.db, entityId);
    return list?.googleId == null;
  }

  private payloadReferencesNullGoogleId(op: PendingOp): boolean {
    if (op.opType !== 'MOVE') return false;
    const payload = JSON.parse(op.payload) as Record<string, unknown>;

    if (typeof payload.parent === 'string') {
      const parent = this.repo.getTaskById(this.db, payload.parent);
      if (parent?.googleId == null) return true;
    }
    if (typeof payload.previous === 'string') {
      const prev = this.repo.getTaskById(this.db, payload.previous);
      if (prev?.googleId == null) return true;
    }
    return false;
  }

  private selectListsForCycle(allLists: TaskList[]): TaskList[] {
    const synced = allLists.filter((l) => l.googleId !== null && !l.deleted);
    if (synced.length === 0) return [];

    const result: TaskList[] = [];

    // Always include selected list if present
    if (this.selectedListId !== null) {
      const selected = synced.find((l) => l.id === this.selectedListId);
      if (selected) result.push(selected);
    }

    // Round-robin one other list
    const others = synced.filter((l) => l.id !== this.selectedListId);
    if (others.length > 0) {
      const idx = this.roundRobinIndex % others.length;
      const next = others[idx];
      if (next) result.push(next);
      this.roundRobinIndex = (idx + 1) % others.length;
    }

    // If no selected list and nothing added, pick one via round-robin
    if (result.length === 0 && synced.length > 0) {
      const idx = this.roundRobinIndex % synced.length;
      const next = synced[idx];
      if (next) result.push(next);
      this.roundRobinIndex = (idx + 1) % synced.length;
    }

    return result;
  }

  private computeNextAttempt(currentAttempts: number, retryAfterSec?: number): string {
    if (retryAfterSec !== undefined && retryAfterSec > 0) {
      // Honor server-specified Retry-After with jitter
      const jitterMs = Math.floor(Math.random() * 1000);
      return new Date(Date.now() + retryAfterSec * 1000 + jitterMs).toISOString();
    }
    const baseMs = 1000;
    const backoffMs = Math.min(baseMs * Math.pow(2, currentAttempts), 60_000);
    // Add jitter: +/- 25% of backoff
    const jitterMs = Math.floor(backoffMs * 0.25 * (Math.random() * 2 - 1));
    return new Date(Date.now() + backoffMs + jitterMs).toISOString();
  }

  private getPollIntervalMs(): number {
    const settingKey = this.focused
      ? 'poll_interval_focused'
      : 'poll_interval_unfocused';
    const setting = this.repo.getSetting(this.db, settingKey);

    const baseMs =
      setting !== undefined
        ? parseInt(setting, 10) * 1000
        : this.focused
          ? DEFAULT_POLL_FOCUSED_MS
          : DEFAULT_POLL_UNFOCUSED_MS;

    if (this.consecutiveFailures >= OFFLINE_THRESHOLD) {
      return Math.min(
        baseMs * Math.pow(2, this.consecutiveFailures - 2),
        MAX_BACKOFF_MS,
      );
    }
    return baseMs;
  }

  private scheduleNext(): void {
    if (!this._isRunning) return;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
    }
    const interval = this.getPollIntervalMs();
    this.pollTimer = setTimeout(() => {
      void this.runCycleGuarded();
    }, interval);
  }

  private setState(newState: SyncState): void {
    if (this.state !== newState) {
      this.state = newState;
      this.emitStatus();
    }
  }

  private emitStatus(): void {
    this.bus.emit('sync:status-changed', this.getStatus());
  }

  private resolveListGoogleId(op: PendingOp): string | null {
    if (op.entityType === 'tasklist') {
      const list = this.repo.getTaskListById(this.db, op.entityId);
      return list?.googleId ?? null;
    }
    if (op.listId !== null) {
      const list = this.repo.getTaskListById(this.db, op.listId);
      return list?.googleId ?? null;
    }
    return null;
  }
}
