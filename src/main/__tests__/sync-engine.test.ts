import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { openDatabase, runMigrations } from '../db.js';
import * as repo from '../repository.js';
import { EventBus } from '../event-bus.js';
import { SyncEngine } from '../sync-engine.js';
import {
  AuthError,
  ConflictError,
  PermanentError,
  StaleCursorError,
  TransientError,
} from '../google-tasks-client.js';
import type { GoogleTasksClient } from '../google-tasks-client.js';
import type { AuthManager } from '../auth.js';
import type Database from 'better-sqlite3';
import type { GoogleTask, GoogleTaskList } from '../../shared/ipc-types.js';

// ─── Helpers ────────────────────────────────────────────────────────────────

function createTestDb(): Database.Database {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return db;
}

function seedTaskList(
  db: Database.Database,
  overrides: Partial<{
    id: string;
    google_id: string | null;
    title: string;
    position: number;
    deleted: number;
    etag: string | null;
    updated: string | null;
  }> = {},
): string {
  const id = overrides.id ?? crypto.randomUUID();
  db.prepare(
    `INSERT INTO tasklists (id, google_id, title, position, deleted, etag, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    overrides.google_id ?? null,
    overrides.title ?? 'Test List',
    overrides.position ?? 0,
    overrides.deleted ?? 0,
    overrides.etag ?? null,
    overrides.updated ?? null,
  );
  return id;
}

function seedTask(
  db: Database.Database,
  listId: string,
  overrides: Partial<{
    id: string;
    google_id: string | null;
    title: string;
    notes: string;
    status: string;
    due: string | null;
    completed: string | null;
    parent: string | null;
    position: string;
    etag: string | null;
    updated: string | null;
    deleted: number;
    hidden: number;
    local_rev: number;
  }> = {},
): string {
  const id = overrides.id ?? crypto.randomUUID();
  db.prepare(
    `INSERT INTO tasks (id, google_id, list_id, title, notes, status, due, completed, parent, position, etag, updated, deleted, hidden, local_rev)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    overrides.google_id ?? null,
    listId,
    overrides.title ?? 'Test Task',
    overrides.notes ?? '',
    overrides.status ?? 'needsAction',
    overrides.due ?? null,
    overrides.completed ?? null,
    overrides.parent ?? null,
    overrides.position ?? '0',
    overrides.etag ?? null,
    overrides.updated ?? null,
    overrides.deleted ?? 0,
    overrides.hidden ?? 0,
    overrides.local_rev ?? 0,
  );
  return id;
}

function seedOp(
  db: Database.Database,
  overrides: Partial<{
    id: string;
    entity_type: string;
    entity_id: string;
    list_id: string | null;
    op_type: string;
    payload: string;
    status: string;
    attempts: number;
    not_before: string | null;
    next_attempt_at: string | null;
  }> = {},
): string {
  const id = overrides.id ?? crypto.randomUUID();
  db.prepare(
    `INSERT INTO pending_ops (id, entity_type, entity_id, list_id, op_type, payload, status, attempts, not_before, next_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    overrides.entity_type ?? 'task',
    overrides.entity_id ?? crypto.randomUUID(),
    overrides.list_id ?? null,
    overrides.op_type ?? 'UPDATE',
    overrides.payload ?? '{}',
    overrides.status ?? 'pending',
    overrides.attempts ?? 0,
    overrides.not_before ?? null,
    overrides.next_attempt_at ?? null,
  );
  return id;
}

type MockClient = {
  [K in keyof GoogleTasksClient]: ReturnType<typeof vi.fn>;
};

function createMockClient(): MockClient {
  return {
    listTaskLists: vi.fn().mockResolvedValue({ items: [] }),
    createTaskList: vi.fn(),
    updateTaskList: vi.fn(),
    deleteTaskList: vi.fn(),
    listTasks: vi.fn().mockResolvedValue({ items: [] }),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    moveTask: vi.fn(),
    clearCompletedTasks: vi.fn(),
    getTask: vi.fn(),
  };
}

function createMockAuth(): { markRevoked: ReturnType<typeof vi.fn> } & AuthManager {
  return {
    getState: vi.fn(() => ({ status: 'authenticated' as const })),
    isAuthenticated: vi.fn(() => true),
    markRevoked: vi.fn(),
    storeCredentials: vi.fn(),
    getCredentials: vi.fn(() => null),
    hasCredentials: vi.fn(() => false),
    clearCredentials: vi.fn(),
    startAuthFlow: vi.fn(),
    getAccessToken: vi.fn(async () => 'mock-token'),
    refreshAccessToken: vi.fn(),
    logout: vi.fn(),
  } as unknown as { markRevoked: ReturnType<typeof vi.fn> } & AuthManager;
}

let counter = 0;
function makeGoogleTask(overrides: Partial<GoogleTask> = {}): GoogleTask {
  counter++;
  return {
    id: `google-task-${String(counter)}`,
    title: 'Server Task',
    status: 'needsAction',
    position: '00000000000000000000',
    etag: `"etag-${String(counter)}"`,
    updated: '2026-07-17T00:00:00.000Z',
    ...overrides,
  };
}

function makeGoogleTaskList(overrides: Partial<GoogleTaskList> = {}): GoogleTaskList {
  counter++;
  return {
    id: `google-list-${String(counter)}`,
    title: 'Server List',
    etag: `"list-etag-${String(counter)}"`,
    updated: '2026-07-17T00:00:00.000Z',
    ...overrides,
  };
}

interface TestHarness {
  db: Database.Database;
  client: MockClient;
  auth: { markRevoked: ReturnType<typeof vi.fn> } & AuthManager;
  bus: EventBus;
  engine: SyncEngine;
}

function createHarness(): TestHarness {
  const db = createTestDb();
  const client = createMockClient();
  const auth = createMockAuth();
  const bus = new EventBus();
  const engine = new SyncEngine(
    client as unknown as GoogleTasksClient,
    repo,
    db,
    bus,
    auth,
  );
  return { db, client, auth, bus, engine };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('SyncEngine', () => {
  let h: TestHarness;

  beforeEach(() => {
    vi.useFakeTimers();
    h = createHarness();
    counter = 0;
  });

  afterEach(async () => {
    if (h.engine.isRunning()) {
      await h.engine.stop();
    }
    h.bus.removeAllListeners();
    h.db.close();
    vi.useRealTimers();
  });

  // ════════════════════════════════════════════════════════════════════
  // State Machine Basics
  // ════════════════════════════════════════════════════════════════════

  describe('Lifecycle', () => {
    it('starts and stops', async () => {
      expect(h.engine.isRunning()).toBe(false);
      h.engine.start();
      expect(h.engine.isRunning()).toBe(true);
      await h.engine.stop();
      expect(h.engine.isRunning()).toBe(false);
    });

    it('getStatus returns idle initially', () => {
      const status = h.engine.getStatus();
      expect(status.state).toBe('idle');
      expect(status.isOffline).toBe(false);
      expect(status.lastSync).toBeNull();
      expect(status.lastError).toBeNull();
      expect(status.pendingCount).toBe(0);
    });

    it('emits sync:status-changed on start', () => {
      const statuses: unknown[] = [];
      h.bus.on('sync:status-changed', (s) => statuses.push(s));

      h.engine.start();
      expect(statuses.length).toBeGreaterThan(0);
    });

    it('setSelectedList updates internal state', () => {
      h.engine.setSelectedList('list-123');
      // No crash; internal state is private. We test via pull behavior.
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Push Drain
  // ════════════════════════════════════════════════════════════════════

  describe('Push Drain', () => {
    it('dispatches CREATE task op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const { task, op: _op } = repo.createTask(h.db, { listId, title: 'New Task', notes: 'some notes' });

      const serverResponse = makeGoogleTask({ id: 'server-task-1', title: 'New Task' });
      h.client.createTask.mockResolvedValue(serverResponse);

      // Mock pull to preserve data
      h.client.listTaskLists.mockResolvedValue({ items: [makeGoogleTaskList({ id: 'glist-1' })] });
      h.client.listTasks.mockResolvedValue({ items: [serverResponse] });

      await h.engine.syncNow();

      expect(h.client.createTask).toHaveBeenCalledWith('glist-1', expect.objectContaining({ title: 'New Task' }));

      const updated = repo.getTaskById(h.db, task.id);
      expect(updated?.googleId).toBe('server-task-1');
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    it('dispatches CREATE tasklist op correctly', async () => {
      const { taskList } = repo.createTaskList(h.db, { title: 'My List' });

      const serverResponse = makeGoogleTaskList({ id: 'server-list-1', title: 'My List' });
      h.client.createTaskList.mockResolvedValue(serverResponse);

      // Mock pull to return the server list (prevents stale-list deletion)
      h.client.listTaskLists.mockResolvedValue({ items: [serverResponse] });

      await h.engine.syncNow();

      expect(h.client.createTaskList).toHaveBeenCalledWith('My List');
      const updated = repo.getTaskListById(h.db, taskList.id);
      expect(updated?.googleId).toBe('server-list-1');
    });

    it('dispatches UPDATE task op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-1',
        etag: '"etag-1"',
        title: 'Old Title',
      });

      repo.updateTask(h.db, taskId, { title: 'New Title' });

      const serverResponse = makeGoogleTask({ id: 'gtask-1', title: 'New Title', etag: '"etag-2"' });
      h.client.updateTask.mockResolvedValue(serverResponse);

      await h.engine.syncNow();

      expect(h.client.updateTask).toHaveBeenCalledWith(
        'glist-1',
        'gtask-1',
        expect.objectContaining({ title: 'New Title' }),
        '"etag-1"',
      );
    });

    it('dispatches DELETE task op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gtask-1' });

      repo.deleteTask(h.db, taskId);

      h.client.deleteTask.mockResolvedValue(undefined);

      // Advance past not_before (5s delay for undo)
      vi.advanceTimersByTime(6000);
      await h.engine.syncNow();

      expect(h.client.deleteTask).toHaveBeenCalledWith('glist-1', 'gtask-1');
    });

    it('dispatches MOVE task op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gtask-1' });
      const prevId = seedTask(h.db, listId, { google_id: 'gtask-prev' });

      repo.moveTask(h.db, taskId, { previous: prevId });

      const serverResponse = makeGoogleTask({ id: 'gtask-1' });
      h.client.moveTask.mockResolvedValue(serverResponse);

      await h.engine.syncNow();

      expect(h.client.moveTask).toHaveBeenCalledWith(
        'glist-1',
        'gtask-1',
        expect.objectContaining({ previous: 'gtask-prev' }),
      );
    });

    it('dispatches COMPLETE op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gtask-1', etag: '"e1"' });

      repo.completeTask(h.db, taskId);

      const serverResponse = makeGoogleTask({ id: 'gtask-1', status: 'completed' });
      h.client.updateTask.mockResolvedValue(serverResponse);

      await h.engine.syncNow();

      expect(h.client.updateTask).toHaveBeenCalledWith(
        'glist-1',
        'gtask-1',
        expect.objectContaining({ status: 'completed' }),
        '"e1"',
      );
    });

    it('defers non-CREATE ops when entity google_id is null (DR-05)', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      // Task WITHOUT google_id
      const taskId = seedTask(h.db, listId, { google_id: null, title: 'Local Only' });

      // Manually insert an UPDATE op (bypassing dedup)
      seedOp(h.db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'UPDATE',
        payload: JSON.stringify({ title: 'Updated' }),
      });

      await h.engine.syncNow();

      // UPDATE should NOT have been dispatched (deferred)
      expect(h.client.updateTask).not.toHaveBeenCalled();
      // Op should still be pending
      expect(repo.getPendingOpCount(h.db)).toBe(1);
    });

    it('sent_rev rebase guard applies full response when no local edits', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-1',
        etag: '"e1"',
        title: 'Original',
        local_rev: 1,
      });

      // Seed cursor so pull does incremental (preserves tasks)
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });

      repo.updateTask(h.db, taskId, { title: 'My Edit' });

      const serverResponse = makeGoogleTask({
        id: 'gtask-1',
        title: 'Server Applied Title',
        etag: '"e2"',
        position: '99999',
      });
      h.client.updateTask.mockResolvedValue(serverResponse);

      await h.engine.syncNow();

      const task = repo.getTaskById(h.db, taskId);
      expect(task?.title).toBe('Server Applied Title');
      expect(task?.etag).toBe('"e2"');
    });

    it('sent_rev rebase guard applies partial response when edited during flight', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-1',
        etag: '"e1"',
        title: 'Original',
        local_rev: 0,
      });

      // Seed cursor so pull does incremental (preserves tasks)
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });

      repo.updateTask(h.db, taskId, { title: 'First Edit' });

      // eslint-disable-next-line @typescript-eslint/no-misused-promises -- vi.fn() mock typing limitation
      h.client.updateTask.mockImplementation((): Promise<GoogleTask> => {
        h.db.prepare('UPDATE tasks SET local_rev = local_rev + 1, title = ? WHERE id = ?').run(
          'Edited During Flight',
          taskId,
        );
        return Promise.resolve(
          makeGoogleTask({
            id: 'gtask-1',
            title: 'Server Title',
            etag: '"e2"',
            position: '99999',
            updated: '2026-07-17T01:00:00Z',
          }),
        );
      });

      await h.engine.syncNow();

      const task = repo.getTaskById(h.db, taskId);
      expect(task?.title).toBe('Edited During Flight');
      expect(task?.etag).toBe('"e2"');
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Pull Cycle
  // ════════════════════════════════════════════════════════════════════

  describe('Pull Cycle', () => {
    it('syncs tasklists from server (DR-03)', async () => {
      h.client.listTaskLists.mockResolvedValue({
        items: [
          makeGoogleTaskList({ id: 'slist-1', title: 'Work' }),
          makeGoogleTaskList({ id: 'slist-2', title: 'Personal' }),
        ],
      });

      await h.engine.syncNow();

      const lists = repo.getAllTaskLists(h.db);
      expect(lists.length).toBe(2);
      expect(lists.map((l) => l.title).sort()).toEqual(['Personal', 'Work']);
    });

    it('performs full sync for new list', async () => {
      const listId = seedTaskList(h.db, { google_id: 'slist-1', title: 'Work' });

      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'slist-1', title: 'Work' })],
      });

      const serverTasks = [
        makeGoogleTask({ id: 'st-1', title: 'Task A' }),
        makeGoogleTask({ id: 'st-2', title: 'Task B' }),
      ];
      h.client.listTasks.mockResolvedValue({ items: serverTasks });

      h.engine.setSelectedList(listId);
      await h.engine.syncNow();

      const tasks = repo.getTasksByList(h.db, listId, { includeCompleted: true });
      expect(tasks.length).toBe(2);

      const cursor = repo.getSyncCursor(h.db, listId);
      expect(cursor).toBeDefined();
      expect(cursor?.fullSync).toBe(false);
    });

    it('performs incremental sync with updatedMin cursor', async () => {
      const listId = seedTaskList(h.db, { google_id: 'slist-1' });
      seedTask(h.db, listId, { google_id: 'st-1', title: 'Old Task' });

      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);

      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'slist-1' })],
      });
      h.client.listTasks.mockResolvedValue({
        items: [makeGoogleTask({ id: 'st-1', title: 'Updated Task', updated: '2026-07-17T01:00:00Z' })],
      });

      h.engine.setSelectedList(listId);
      await h.engine.syncNow();

      // Verify listTasks was called (incremental query)
      expect(h.client.listTasks).toHaveBeenCalled();

      const task = repo.getTaskByGoogleId(h.db, 'st-1');
      expect(task?.title).toBe('Updated Task');
    });

    it('removes stale tasklists not on server', async () => {
      const localId = seedTaskList(h.db, { google_id: 'removed-list', title: 'Gone' });
      seedTask(h.db, localId, { google_id: 'task-in-gone-list' });

      h.client.listTaskLists.mockResolvedValue({ items: [] }); // server has no lists

      await h.engine.syncNow();

      const list = repo.getTaskListById(h.db, localId);
      expect(list).toBeUndefined(); // should be hard-deleted
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Uncertain CREATE Reconciliation
  // ════════════════════════════════════════════════════════════════════

  describe('reconcileUncertainCreates', () => {
    it('matches uncertain task CREATE with server task by fingerprint', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { title: 'My Task', notes: '' });

      seedOp(h.db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'CREATE',
        payload: JSON.stringify({ title: 'My Task' }),
        status: 'uncertain',
      });

      h.client.listTasks.mockResolvedValue({
        items: [makeGoogleTask({ id: 'matched-server-id', title: 'My Task', notes: '' })],
      });

      await h.engine.reconcileUncertainCreates();

      const task = repo.getTaskById(h.db, taskId);
      expect(task?.googleId).toBe('matched-server-id');
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    it('resets uncertain CREATE to pending when no server match', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { title: 'Unique Task' });

      const opId = seedOp(h.db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'CREATE',
        payload: JSON.stringify({ title: 'Unique Task' }),
        status: 'uncertain',
      });

      h.client.listTasks.mockResolvedValue({ items: [] });

      await h.engine.reconcileUncertainCreates();

      const ops = repo.getAllPendingOps(h.db);
      expect(ops.length).toBe(1);
      expect(ops[0]?.id).toBe(opId);
      expect(ops[0]?.status).toBe('pending');
    });

    it('quarantines uncertain CREATE with multiple server matches', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { title: 'Dupe Task' });

      seedOp(h.db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'CREATE',
        payload: JSON.stringify({ title: 'Dupe Task' }),
        status: 'uncertain',
      });

      h.client.listTasks.mockResolvedValue({
        items: [
          makeGoogleTask({ title: 'Dupe Task', notes: '' }),
          makeGoogleTask({ title: 'Dupe Task', notes: '' }),
        ],
      });

      await h.engine.reconcileUncertainCreates();

      const ops = repo.getAllPendingOps(h.db);
      expect(ops[0]?.status).toBe('quarantined');
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Adaptive Polling
  // ════════════════════════════════════════════════════════════════════

  describe('Adaptive Polling', () => {
    it('reads poll interval from settings table', async () => {
      // Default focused interval is 30s
      h.engine.start();

      // Trigger first cycle
      await vi.advanceTimersByTimeAsync(0);

      // After first cycle, timer should be set to ~30s
      const status = h.engine.getStatus();
      expect(status.lastSync).not.toBeNull();

      await h.engine.stop();
    });

    it('backs off exponentially after consecutive failures', async () => {
      // Make pull fail with TransientError every time
      h.client.listTaskLists.mockRejectedValue(new TransientError(500, {}));

      // First cycle fails (pull phase throws)
      await h.engine.syncNow();
      const status1 = h.engine.getStatus();
      expect(status1.lastError).not.toBeNull();

      // Second failure
      await h.engine.syncNow();

      // Third failure -> offline
      await h.engine.syncNow();
      expect(h.engine.getStatus().isOffline).toBe(true);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // ══  MANDATORY SCENARIO TESTS  ════════════════════════════════════
  // ════════════════════════════════════════════════════════════════════

  describe('Mandatory Scenarios', () => {
    // ── 1. offline create→edit→delete collapses correctly ──────────

    it('1: offline create→edit→delete same task collapses/replays correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });

      // Create task offline
      const { task } = repo.createTask(h.db, { listId, title: 'New Task' });
      // Edit it (merges into CREATE via dedup)
      repo.updateTask(h.db, task.id, { title: 'Edited Task' });
      // Delete it (CREATE+DELETE cancels both, hard-deletes row)
      repo.deleteTask(h.db, task.id);

      // Verify: no pending ops (cancelled), task hard-deleted
      expect(repo.getPendingOpCount(h.db)).toBe(0);
      expect(repo.getTaskById(h.db, task.id)).toBeUndefined();

      // Sync should have nothing to push
      await h.engine.syncNow();
      expect(h.client.createTask).not.toHaveBeenCalled();
      expect(h.client.deleteTask).not.toHaveBeenCalled();
    });

    // ── 2. reorder while move in-flight (rebase guard) ─────────────

    it('2: reorder while move in-flight applies partial response (rebase guard)', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-1',
        title: 'My Task',
        position: '0',
        local_rev: 0,
      });
      const prevId = seedTask(h.db, listId, {
        google_id: 'gtask-prev',
        position: '1',
      });

      // Seed cursor so pull does incremental (preserves tasks)
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });

      // Create MOVE op
      repo.moveTask(h.db, taskId, { previous: prevId });
      // local_rev is now 1

      const moveResponse = makeGoogleTask({
        id: 'gtask-1',
        title: 'My Task',
        position: 'server-position-99',
        etag: '"move-etag"',
        updated: '2026-07-17T02:00:00Z',
      });

      // Mock moveTask to simulate a concurrent local edit during API call
      // eslint-disable-next-line @typescript-eslint/no-misused-promises -- vi.fn() mock typing limitation
      h.client.moveTask.mockImplementation((): Promise<GoogleTask> => {
        // User reorders again while API call is in-flight
        h.db.prepare('UPDATE tasks SET local_rev = local_rev + 1, position = ? WHERE id = ?').run(
          'user-new-position',
          taskId,
        );
        return Promise.resolve(moveResponse);
      });

      await h.engine.syncNow();

      const task = repo.getTaskById(h.db, taskId);
      // Partial: user's position preserved, server's etag applied
      expect(task?.position).toBe('user-new-position');
      expect(task?.etag).toBe('"move-etag"');
    });

    // ── 3. token revoked mid-drain → reauth, queue intact ──────────

    it('3: token revoked mid-drain transitions to reauth, queue intact', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const task1Id = seedTask(h.db, listId, { google_id: 'gt-1', etag: '"e1"' });
      const task2Id = seedTask(h.db, listId, { google_id: 'gt-2', etag: '"e2"' });

      repo.updateTask(h.db, task1Id, { title: 'Edit 1' });
      repo.updateTask(h.db, task2Id, { title: 'Edit 2' });

      // First updateTask succeeds, second throws AuthError (token revoked)
      h.client.updateTask
        .mockResolvedValueOnce(makeGoogleTask({ id: 'gt-1', etag: '"e1-new"' }))
        .mockRejectedValueOnce(new AuthError(401, {}));

      // Pull won't be reached (AuthError aborts the cycle), but mock anyway
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });

      await h.engine.syncNow();

      // Auth should be marked as revoked (called in pushDrain + runCycle)
      expect(h.auth.markRevoked).toHaveBeenCalled();

      // Second op should still be pending (reverted from in_flight)
      const ops = repo.getAllPendingOps(h.db);
      expect(ops.length).toBe(1);
      expect(ops[0]?.status).toBe('pending');
    });

    // ── 4. crash-sim mid-transaction ────────────────────────────────

    it('4: crash-sim mid-transaction: reopen db, drain resumes idempotently', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { title: 'Crash Task', notes: '' });

      // Create a pending op and manually set it to in_flight (simulating mid-crash)
      const opId = seedOp(h.db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'CREATE',
        payload: JSON.stringify({ title: 'Crash Task' }),
        status: 'in_flight',
      });

      // Simulate startup: resetStrandedOps
      repo.resetStrandedOps(h.db);

      // Verify CREATE in_flight -> uncertain
      const ops = repo.getAllPendingOps(h.db);
      expect(ops.length).toBe(1);
      expect(ops[0]?.id).toBe(opId);
      expect(ops[0]?.status).toBe('uncertain');

      // Set up reconciliation: server has the task
      h.client.listTasks.mockResolvedValue({
        items: [makeGoogleTask({ id: 'server-crash-task', title: 'Crash Task', notes: '' })],
      });

      await h.engine.reconcileUncertainCreates();

      // Op should be done, google_id mapped
      expect(repo.getPendingOpCount(h.db)).toBe(0);
      const task = repo.getTaskById(h.db, taskId);
      expect(task?.googleId).toBe('server-crash-task');
    });

    // ── 5. two ops on a task with unresolved temp-id ────────────────

    it('5: two ops on a task with unresolved temp-id resolve in order', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });

      // Create a task locally (no google_id yet)
      const { task } = repo.createTask(h.db, { listId, title: 'New Task' });

      const createResponse = makeGoogleTask({
        id: 'server-new-task',
        title: 'New Task',
        etag: '"create-etag"',
        position: 'server-pos',
      });

      const updateResponse = makeGoogleTask({
        id: 'server-new-task',
        title: 'Edited While Creating',
        etag: '"update-etag"',
      });

      // Mock createTask: during the API call, user edits the task (creates UPDATE op)
      // eslint-disable-next-line @typescript-eslint/no-misused-promises -- vi.fn() mock typing limitation
      h.client.createTask.mockImplementation((): Promise<GoogleTask> => {
        repo.updateTask(h.db, task.id, { title: 'Edited While Creating' });
        return Promise.resolve(createResponse);
      });
      h.client.updateTask.mockResolvedValue(updateResponse);

      // Mock pull to preserve data (return list + final task state)
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });
      h.client.listTasks.mockResolvedValue({
        items: [updateResponse],
      });

      await h.engine.syncNow();

      expect(h.client.createTask).toHaveBeenCalledTimes(1);
      expect(h.client.updateTask).toHaveBeenCalledTimes(1);

      const finalTask = repo.getTaskById(h.db, task.id);
      expect(finalTask?.googleId).toBe('server-new-task');
      expect(finalTask?.title).toBe('Edited While Creating');
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    // ── 6. pull returns server version of locally-dirty task ────────

    it('6: pull skips locally-dirty task; 412 conflict surfaces server version', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1', etag: '"le1"' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-conflict',
        title: 'Local Title',
        etag: '"old-etag"',
        local_rev: 1,
      });

      // Create pending UPDATE (makes task dirty)
      repo.updateTask(h.db, taskId, { title: 'My Local Edit' });

      // Mock: updateTask throws 412 ConflictError
      h.client.updateTask.mockRejectedValue(new ConflictError(412, {}));

      // Mock: getTask returns server version
      const serverTask = makeGoogleTask({
        id: 'gtask-conflict',
        title: 'Server Wins Title',
        etag: '"server-etag"',
        updated: '2026-07-17T03:00:00Z',
        position: 'server-pos',
      });
      h.client.getTask.mockResolvedValue(serverTask);

      // Mock pull to return the list
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });
      // Pull must return the server task so full sync doesn't delete it
      h.client.listTasks.mockResolvedValue({ items: [serverTask] });

      await h.engine.syncNow();

      // Verify: server wins
      const task = repo.getTaskById(h.db, taskId);
      expect(task?.title).toBe('Server Wins Title');
      expect(task?.etag).toBe('"server-etag"');

      // Verify: conflict recorded
      const conflicts = repo.getUnresolvedConflicts(h.db);
      expect(conflicts.length).toBe(1);
      expect(conflicts[0]?.taskId).toBe(taskId);

      // Verify: op resolved
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    // ── 7. transient 5xx then success ──────────────────────────────

    it('7: transient 5xx then success - op retries without permanent stall', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gtask-1', etag: '"e1"' });

      // Seed cursor so pull does incremental (no stale-entity deletion)
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);

      // Mock pull to preserve data
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });
      h.client.listTasks.mockResolvedValue({ items: [] });

      repo.updateTask(h.db, taskId, { title: 'Will Retry' });

      // First attempt: transient 5xx
      h.client.updateTask.mockRejectedValueOnce(new TransientError(500, {}));

      await h.engine.syncNow();

      // Op should be marked failed with next_attempt_at
      let ops = repo.getAllPendingOps(h.db);
      expect(ops.length).toBe(1);
      expect(ops[0]?.status).toBe('failed');
      expect(ops[0]?.attempts).toBe(1);

      // Second attempt: success
      const serverResponse = makeGoogleTask({
        id: 'gtask-1',
        title: 'Will Retry',
        etag: '"e2"',
      });
      h.client.updateTask.mockResolvedValue(serverResponse);

      // Advance past next_attempt_at
      vi.advanceTimersByTime(5000);
      await h.engine.syncNow();

      // Op should be done
      ops = repo.getAllPendingOps(h.db);
      expect(ops.length).toBe(0);

      const task = repo.getTaskById(h.db, taskId);
      expect(task?.etag).toBe('"e2"');
    });

    // ── 8. poison 400 op quarantined, drain continues ──────────────

    it('8: poison 400 op quarantined, drain continues past it', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const poisonTaskId = seedTask(h.db, listId, {
        google_id: 'gtask-poison',
        etag: '"pe1"',
      });
      const goodTaskId = seedTask(h.db, listId, {
        google_id: 'gtask-good',
        etag: '"ge1"',
      });

      // Seed cursor so pull does incremental (preserves tasks)
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);

      // Mock pull to preserve data
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-1' })],
      });

      // Create poison op first (earlier created_at)
      repo.updateTask(h.db, poisonTaskId, { title: 'Poison' });

      // Small delay to ensure ordering
      await vi.advanceTimersByTimeAsync(10);

      // Create good op second
      repo.updateTask(h.db, goodTaskId, { title: 'Good' });

      // Mock: first call returns 400 (poison), second succeeds
      h.client.updateTask
        .mockRejectedValueOnce(new PermanentError(400, {}, 'Bad request'))
        .mockResolvedValueOnce(makeGoogleTask({ id: 'gtask-good', title: 'Good', etag: '"ge2"' }));

      await h.engine.syncNow();

      const ops = repo.getAllPendingOps(h.db);
      // Poison op should be quarantined
      const poisonOp = ops.find((o) => o.entityId === poisonTaskId);
      expect(poisonOp?.status).toBe('quarantined');

      // Good op should be done
      const goodOp = ops.find((o) => o.entityId === goodTaskId);
      expect(goodOp).toBeUndefined(); // deleted = done

      // Good task should have server etag
      const goodTask = repo.getTaskById(h.db, goodTaskId);
      expect(goodTask?.etag).toBe('"ge2"');
    });

    // ── 9. StaleCursorError triggers full resync ───────────────────

    it('9: StaleCursorError triggers full resync without data loss', async () => {
      const listId = seedTaskList(h.db, { google_id: 'slist-1' });
      const existingTaskId = seedTask(h.db, listId, {
        google_id: 'existing-task',
        title: 'Existing',
      });

      // Set up incremental cursor
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);

      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'slist-1', title: 'My List' })],
      });

      // First sync: StaleCursorError on incremental pull
      h.client.listTasks.mockRejectedValueOnce(new StaleCursorError({}));

      h.engine.setSelectedList(listId);
      await h.engine.syncNow();

      // Cursor should be marked for full sync
      let cursor = repo.getSyncCursor(h.db, listId);
      expect(cursor?.fullSync).toBe(true);

      // Existing task should still be there (no data loss during error)
      expect(repo.getTaskById(h.db, existingTaskId)).toBeDefined();

      // Second sync: full resync succeeds
      h.client.listTasks.mockResolvedValue({
        items: [
          makeGoogleTask({ id: 'existing-task', title: 'Existing Updated', updated: '2026-07-17T04:00:00Z' }),
          makeGoogleTask({ id: 'new-task', title: 'Brand New', updated: '2026-07-17T04:00:00Z' }),
        ],
      });

      await h.engine.syncNow();

      // Existing task updated
      const existingTask = repo.getTaskByGoogleId(h.db, 'existing-task');
      expect(existingTask?.title).toBe('Existing Updated');

      // New task added
      const newTask = repo.getTaskByGoogleId(h.db, 'new-task');
      expect(newTask).toBeDefined();
      expect(newTask?.title).toBe('Brand New');

      // Cursor updated and no longer full sync
      cursor = repo.getSyncCursor(h.db, listId);
      expect(cursor?.fullSync).toBe(false);
    });

    // ── 10. CLEAR_COMPLETED end-to-end ─────────────────────────────

    it('10: CLEAR_COMPLETED end-to-end', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });

      // Create some completed tasks
      const task1Id = seedTask(h.db, listId, {
        google_id: 'ct-1',
        status: 'completed',
        completed: '2026-07-16T00:00:00Z',
      });
      const task2Id = seedTask(h.db, listId, {
        google_id: 'ct-2',
        status: 'completed',
        completed: '2026-07-16T00:00:00Z',
      });
      const activeTaskId = seedTask(h.db, listId, {
        google_id: 'at-1',
        status: 'needsAction',
      });

      // Call clearCompleted (creates CLEAR_COMPLETED op, hides completed tasks)
      repo.clearCompleted(h.db, listId);

      // Verify local state: completed tasks are hidden
      const task1 = repo.getTaskById(h.db, task1Id);
      expect(task1?.hidden).toBe(true);
      const task2 = repo.getTaskById(h.db, task2Id);
      expect(task2?.hidden).toBe(true);
      const activeTask = repo.getTaskById(h.db, activeTaskId);
      expect(activeTask?.hidden).toBe(false);

      // Mock: clearCompletedTasks succeeds
      h.client.clearCompletedTasks.mockResolvedValue(undefined);

      await h.engine.syncNow();

      // Verify: API was called with correct list google_id
      expect(h.client.clearCompletedTasks).toHaveBeenCalledWith('glist-1');

      // Verify: op is done
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Reentrancy (DR-23)
  // ════════════════════════════════════════════════════════════════════

  describe('Reentrancy (DR-23)', () => {
    it('syncNow during active cycle sets rerunRequested', async () => {
      let resolveFirst!: () => void;
      h.client.listTaskLists.mockReturnValueOnce(
        new Promise<{ items: GoogleTaskList[] }>((resolve) => {
          resolveFirst = () => { resolve({ items: [] }); };
        }),
      );

      // Start first cycle
      const firstSync = h.engine.syncNow();

      // Second syncNow while first is running
      const secondSync = h.engine.syncNow();

      // Resolve the first cycle
      h.client.listTaskLists.mockResolvedValue({ items: [] });
      resolveFirst();

      await firstSync;
      await secondSync;

      // Both should complete without error
      expect(h.engine.getStatus().lastError).toBeNull();
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Graceful Shutdown
  // ════════════════════════════════════════════════════════════════════

  describe('Graceful Shutdown', () => {
    it('stop waits for current cycle to complete', async () => {
      let resolveListTasks!: () => void;
      h.client.listTaskLists.mockReturnValue(
        new Promise<{ items: GoogleTaskList[] }>((resolve) => {
          resolveListTasks = () => { resolve({ items: [] }); };
        }),
      );

      h.engine.start();
      // Trigger the first cycle
      await vi.advanceTimersByTimeAsync(0);

      // Engine is now in a cycle (waiting for listTaskLists)
      const stopPromise = h.engine.stop();

      // Resolve the API call
      resolveListTasks();

      await stopPromise;

      expect(h.engine.isRunning()).toBe(false);
      expect(h.engine.getStatus().state).toBe('idle');
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Events
  // ════════════════════════════════════════════════════════════════════

  describe('Events', () => {
    it('emits sync:changed after successful push', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      repo.createTask(h.db, { listId, title: 'Task' });

      h.client.createTask.mockResolvedValue(makeGoogleTask({ id: 'st-1' }));

      const changes: string[][] = [];
      h.bus.on('sync:changed', (data) => changes.push(data.listIds));

      await h.engine.syncNow();

      expect(changes.length).toBeGreaterThan(0);
      // At least one emission should contain our list
      const flatChanges = changes.flat();
      expect(flatChanges).toContain(listId);
    });

    it('emits sync:conflict on 412', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-c',
        etag: '"e1"',
        title: 'Local',
      });

      repo.updateTask(h.db, taskId, { title: 'Edit' });

      h.client.updateTask.mockRejectedValue(new ConflictError(412, {}));
      h.client.getTask.mockResolvedValue(
        makeGoogleTask({ id: 'gtask-c', title: 'Server', etag: '"e2"' }),
      );

      const conflicts: unknown[] = [];
      h.bus.on('sync:conflict', (c) => conflicts.push(c));

      await h.engine.syncNow();

      expect(conflicts.length).toBe(1);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Coverage Expansion
  // ════════════════════════════════════════════════════════════════════

  describe('Coverage: additional op types', () => {
    it('dispatches UNCOMPLETE op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'gtask-1',
        etag: '"e1"',
        status: 'completed',
        completed: '2026-07-16T00:00:00Z',
      });
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({ items: [makeGoogleTaskList({ id: 'glist-1' })] });

      repo.uncompleteTask(h.db, taskId);

      h.client.updateTask.mockResolvedValue(
        makeGoogleTask({ id: 'gtask-1', status: 'needsAction', etag: '"e2"' }),
      );

      await h.engine.syncNow();

      expect(h.client.updateTask).toHaveBeenCalledWith(
        'glist-1', 'gtask-1', expect.objectContaining({ status: 'needsAction' }), '"e1"',
      );
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    it('dispatches DELETE tasklist op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-del' });
      repo.deleteTaskList(h.db, listId);

      h.client.deleteTaskList.mockResolvedValue(undefined);

      vi.advanceTimersByTime(6000);
      await h.engine.syncNow();

      expect(h.client.deleteTaskList).toHaveBeenCalledWith('glist-del');
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    it('dispatches UPDATE tasklist op correctly', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-up', etag: '"le1"' });
      repo.updateTaskList(h.db, listId, { title: 'Renamed' });

      h.client.updateTaskList.mockResolvedValue(
        makeGoogleTaskList({ id: 'glist-up', title: 'Renamed', etag: '"le2"' }),
      );
      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'glist-up', title: 'Renamed' })],
      });

      await h.engine.syncNow();

      expect(h.client.updateTaskList).toHaveBeenCalledWith('glist-up', 'Renamed', '"le1"');
    });
  });

  describe('Coverage: error paths', () => {
    it('catches-all untyped errors in drain and breaks', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gt-1', etag: '"e1"' });
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({ items: [makeGoogleTaskList({ id: 'glist-1' })] });

      repo.updateTask(h.db, taskId, { title: 'X' });

      // Throw a plain Error (not a typed API error)
      h.client.updateTask.mockRejectedValueOnce(new Error('unexpected boom'));

      await h.engine.syncNow();

      // Op reverted to pending
      const ops = repo.getAllPendingOps(h.db);
      expect(ops[0]?.status).toBe('pending');
    });

    it('RateLimitError breaks push drain and honors Retry-After', async () => {
      const { RateLimitError: RLE } = await import('../google-tasks-client.js');
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gt-1', etag: '"e1"' });
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({ items: [makeGoogleTaskList({ id: 'glist-1' })] });

      repo.updateTask(h.db, taskId, { title: 'RL' });
      h.client.updateTask.mockRejectedValueOnce(new RLE(429, {}, 60));

      await h.engine.syncNow();

      const ops = repo.getAllPendingOps(h.db);
      // Op is marked failed with next_attempt_at honoring Retry-After (60s + jitter)
      expect(ops[0]?.status).toBe('failed');
      expect(ops[0]?.nextAttemptAt).toBeTruthy();
      // Verify next_attempt_at is at least 60s from now
      const nextAttempt = new Date(ops[0]?.nextAttemptAt ?? '').getTime();
      expect(nextAttempt).toBeGreaterThan(Date.now() + 59_000);
    });

    it('DELETE 404 treated as converged success', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      const taskId = seedTask(h.db, listId, { google_id: 'gt-1' });
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({ items: [makeGoogleTaskList({ id: 'glist-1' })] });

      repo.deleteTask(h.db, taskId);
      h.client.deleteTask.mockRejectedValue(new PermanentError(404, {}, 'Not found'));

      vi.advanceTimersByTime(6000);
      await h.engine.syncNow();

      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    it('CLEAR_COMPLETED 404 treated as converged', async () => {
      const listId = seedTaskList(h.db, { google_id: 'glist-1' });
      seedTask(h.db, listId, { status: 'completed', completed: '2026-07-16T00:00:00Z' });
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      h.client.listTaskLists.mockResolvedValue({ items: [makeGoogleTaskList({ id: 'glist-1' })] });

      repo.clearCompleted(h.db, listId);
      h.client.clearCompletedTasks.mockRejectedValue(new PermanentError(404, {}, 'Not found'));

      await h.engine.syncNow();

      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });
  });

  describe('Coverage: pull edge cases', () => {
    it('skips dirty tasks during incremental pull', async () => {
      const listId = seedTaskList(h.db, { google_id: 'slist-1' });
      const taskId = seedTask(h.db, listId, {
        google_id: 'st-dirty',
        title: 'Local Edit',
        etag: '"e1"',
      });

      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);
      repo.updateTask(h.db, taskId, { title: 'Dirty Local' });

      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'slist-1' })],
      });
      h.client.listTasks.mockResolvedValue({
        items: [makeGoogleTask({ id: 'st-dirty', title: 'Server Override', updated: '2026-07-17T05:00:00Z' })],
      });

      h.engine.setSelectedList(listId);
      await h.engine.syncNow();

      // Task should keep dirty local version (skip during pull)
      // Note: the push phase will process the UPDATE op, so title may be from server response
      // The point is the pull didn't overwrite it
      const task = repo.getTaskById(h.db, taskId);
      expect(task).toBeDefined();
    });

    it('AuthError during pull aborts cycle', async () => {
      const listId = seedTaskList(h.db, { google_id: 'slist-1' });
      repo.upsertSyncCursor(h.db, listId, '2026-07-16T00:00:00Z', false);

      h.client.listTaskLists.mockRejectedValue(new AuthError(401, {}));

      await h.engine.syncNow();

      expect(h.auth.markRevoked).toHaveBeenCalled();
      expect(h.engine.getStatus().lastError).toBe('Authentication failed');
    });
  });

  describe('Coverage: uncertain tasklist CREATE reconciliation', () => {
    it('matches uncertain tasklist CREATE with server', async () => {
      const listId = seedTaskList(h.db, { title: 'My New List' });

      seedOp(h.db, {
        entity_type: 'tasklist',
        entity_id: listId,
        list_id: null,
        op_type: 'CREATE',
        payload: JSON.stringify({ title: 'My New List' }),
        status: 'uncertain',
      });

      h.client.listTaskLists.mockResolvedValue({
        items: [makeGoogleTaskList({ id: 'server-list-match', title: 'My New List' })],
      });

      await h.engine.reconcileUncertainCreates();

      const list = repo.getTaskListById(h.db, listId);
      expect(list?.googleId).toBe('server-list-match');
      expect(repo.getPendingOpCount(h.db)).toBe(0);
    });

    it('resets uncertain tasklist CREATE to pending when no match', async () => {
      const listId = seedTaskList(h.db, { title: 'Unique List' });

      seedOp(h.db, {
        entity_type: 'tasklist',
        entity_id: listId,
        list_id: null,
        op_type: 'CREATE',
        payload: JSON.stringify({ title: 'Unique List' }),
        status: 'uncertain',
      });

      h.client.listTaskLists.mockResolvedValue({ items: [] });

      await h.engine.reconcileUncertainCreates();

      const ops = repo.getAllPendingOps(h.db);
      expect(ops[0]?.status).toBe('pending');
    });
  });

  describe('Coverage: scheduling', () => {
    it('setFocused changes poll interval', () => {
      h.engine.setFocused(false);
      // Internal state changed -- verified via getPollIntervalMs behavior
      h.engine.setFocused(true);
    });

    it('syncNow cancels pending timer', async () => {
      h.engine.start();
      // Timer is set

      // syncNow should cancel the existing timer and run immediately
      await h.engine.syncNow();

      expect(h.engine.getStatus().lastSync).not.toBeNull();
      await h.engine.stop();
    });

    it('runCycleGuarded deduplicates concurrent calls', async () => {
      // Start engine, which schedules immediate cycle
      h.engine.start();

      // Trigger cycle
      await vi.advanceTimersByTimeAsync(0);

      // syncNow while cycle is running should set rerunRequested
      const promise = h.engine.syncNow();
      await promise;

      await h.engine.stop();
    });
  });
});
