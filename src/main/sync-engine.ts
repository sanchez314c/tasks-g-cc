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
import type { SyncStatus } from '../shared/ipc-types.js';
import type { AuthManager } from './auth.js';
import type { EventBus } from './event-bus.js';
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

// ─── SyncEngine ─────────────────────────────────────────────────────────────

export class SyncEngine {
  private readonly client: GoogleTasksClient;
  private readonly repo: typeof repo;
  private readonly db: Database.Database;
  private readonly bus: EventBus;
  private readonly authManager: AuthManager;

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
    // Read to satisfy noUnusedLocals; used by methods when implemented
    void [this.client, this.repo, this.db, this.bus, this.authManager];
  }

  // ── Lifecycle ─────────────────────────────────────────────────────

  start(): void {
    throw new Error('NotImplemented: SyncEngine.start -- Skill 11');
  }

  stop(): Promise<void> {
    throw new Error('NotImplemented: SyncEngine.stop -- Skill 11');
  }

  isRunning(): boolean {
    throw new Error('NotImplemented: SyncEngine.isRunning -- Skill 11');
  }

  // ── Manual Triggers ───────────────────────────────────────────────

  syncNow(): Promise<void> {
    throw new Error('NotImplemented: SyncEngine.syncNow -- Skill 11');
  }

  // ── State ─────────────────────────────────────────────────────────

  getStatus(): SyncStatus {
    throw new Error('NotImplemented: SyncEngine.getStatus -- Skill 11');
  }

  // ── Startup Recovery ──────────────────────────────────────────────

  reconcileUncertainCreates(): Promise<void> {
    throw new Error('NotImplemented: SyncEngine.reconcileUncertainCreates -- Skill 11');
  }

  // ── Selected List ─────────────────────────────────────────────────

  setSelectedList(_listId: string | null): void {
    throw new Error('NotImplemented: SyncEngine.setSelectedList -- Skill 11');
  }
}
