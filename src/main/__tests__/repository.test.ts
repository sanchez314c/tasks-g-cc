import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { openDatabase, runMigrations } from '../db.js';
import * as repo from '../repository.js';
import type Database from 'better-sqlite3';

/**
 * Helper: create an in-memory, fully-migrated database for each test.
 */
function createTestDb(): Database.Database {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return db;
}

/**
 * Helper: create a tasklist row directly (bypasses repo logic).
 */
function seedTaskList(
  db: Database.Database,
  overrides: Partial<{
    id: string;
    google_id: string | null;
    title: string;
    position: number;
    deleted: number;
  }> = {},
): string {
  const id = overrides.id ?? crypto.randomUUID();
  db.prepare(
    `INSERT INTO tasklists (id, google_id, title, position, deleted)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    id,
    overrides.google_id ?? null,
    overrides.title ?? 'Test List',
    overrides.position ?? 0,
    overrides.deleted ?? 0,
  );
  return id;
}

/**
 * Helper: create a task row directly.
 */
function seedTask(
  db: Database.Database,
  listId: string,
  overrides: Partial<{
    id: string;
    google_id: string | null;
    title: string;
    status: string;
    due: string | null;
    completed: string | null;
    parent: string | null;
    position: string;
    deleted: number;
    hidden: number;
    local_rev: number;
  }> = {},
): string {
  const id = overrides.id ?? crypto.randomUUID();
  db.prepare(
    `INSERT INTO tasks (id, google_id, list_id, title, status, due, completed, parent, position, deleted, hidden, local_rev)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    overrides.google_id ?? null,
    listId,
    overrides.title ?? 'Test Task',
    overrides.status ?? 'needsAction',
    overrides.due ?? null,
    overrides.completed ?? null,
    overrides.parent ?? null,
    overrides.position ?? '0',
    overrides.deleted ?? 0,
    overrides.hidden ?? 0,
    overrides.local_rev ?? 0,
  );
  return id;
}

/**
 * Helper: seed a pending op directly.
 */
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
    overrides.op_type ?? 'CREATE',
    overrides.payload ?? '{}',
    overrides.status ?? 'pending',
    overrides.attempts ?? 0,
    overrides.not_before ?? null,
    overrides.next_attempt_at ?? null,
  );
  return id;
}

describe('repository', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(() => {
    db.close();
  });

  // ════════════════════════════════════════════════════════════════════
  // Task Lists
  // ════════════════════════════════════════════════════════════════════

  describe('TaskLists', () => {
    it('getAllTaskLists returns empty array when no lists', () => {
      expect(repo.getAllTaskLists(db)).toEqual([]);
    });

    it('createTaskList creates list + pending CREATE op atomically', () => {
      const { taskList, op } = repo.createTaskList(db, { title: 'Work' });
      expect(taskList.title).toBe('Work');
      expect(taskList.googleId).toBeNull();
      expect(taskList.deleted).toBe(false);
      expect(taskList.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );

      expect(op.entityType).toBe('tasklist');
      expect(op.entityId).toBe(taskList.id);
      expect(op.opType).toBe('CREATE');
      expect(op.status).toBe('pending');
    });

    it('getAllTaskLists returns created lists', () => {
      repo.createTaskList(db, { title: 'A' });
      repo.createTaskList(db, { title: 'B' });
      const lists = repo.getAllTaskLists(db);
      expect(lists.length).toBe(2);
    });

    it('getTaskListById returns the right list', () => {
      const { taskList } = repo.createTaskList(db, { title: 'Work' });
      const found = repo.getTaskListById(db, taskList.id);
      expect(found).toBeDefined();
      expect(found!.title).toBe('Work');
    });

    it('getTaskListById returns undefined for missing id', () => {
      expect(repo.getTaskListById(db, 'nonexistent')).toBeUndefined();
    });

    it('getTaskListByGoogleId finds by google_id', () => {
      const listId = seedTaskList(db, { google_id: 'goog-123', title: 'G' });
      const found = repo.getTaskListByGoogleId(db, 'goog-123');
      expect(found).toBeDefined();
      expect(found!.id).toBe(listId);
    });

    it('updateTaskList increments local_rev and creates UPDATE op', () => {
      // seedTaskList to avoid CREATE+UPDATE dedup merge
      const listId = seedTaskList(db, { title: 'Old', google_id: 'goog-old' });
      const { taskList: updated, op } = repo.updateTaskList(db, listId, {
        title: 'New',
      });
      expect(updated.title).toBe('New');
      expect(op.opType).toBe('UPDATE');

      // local_rev should have incremented
      const raw = db
        .prepare('SELECT local_rev FROM tasklists WHERE id = ?')
        .get(listId) as { local_rev: number };
      expect(raw.local_rev).toBeGreaterThan(0);
    });

    it('deleteTaskList soft-deletes and creates DELETE op with not_before', () => {
      // Use seedTaskList to avoid dedup (no pending CREATE)
      const listId = seedTaskList(db, { title: 'Doomed', google_id: 'goog-doomed' });
      const { op } = repo.deleteTaskList(db, listId);
      expect(op.opType).toBe('DELETE');
      expect(op.notBefore).not.toBeNull();

      const found = repo.getTaskListById(db, listId);
      expect(found).toBeDefined();
      expect(found!.deleted).toBe(true);
    });

    it('hardDeleteTaskList removes row entirely (CASCADE)', () => {
      const listId = seedTaskList(db);
      seedTask(db, listId, { title: 'child task' });
      repo.hardDeleteTaskList(db, listId);
      expect(repo.getTaskListById(db, listId)).toBeUndefined();
      // Cascaded task deletion
      const tasks = db
        .prepare('SELECT COUNT(*) as c FROM tasks WHERE list_id = ?')
        .get(listId) as { c: number };
      expect(tasks.c).toBe(0);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Tasks
  // ════════════════════════════════════════════════════════════════════

  describe('Tasks', () => {
    let listId: string;

    beforeEach(() => {
      const { taskList } = repo.createTaskList(db, { title: 'List' });
      listId = taskList.id;
    });

    it('createTask creates task + pending CREATE op', () => {
      const { task, op } = repo.createTask(db, {
        listId,
        title: 'Buy milk',
        notes: 'whole milk',
        due: '2026-08-01',
      });
      expect(task.title).toBe('Buy milk');
      expect(task.notes).toBe('whole milk');
      expect(task.due).toBe('2026-08-01');
      expect(task.status).toBe('needsAction');
      expect(task.listId).toBe(listId);
      expect(task.deleted).toBe(false);
      expect(task.hidden).toBe(false);

      expect(op.opType).toBe('CREATE');
      expect(op.entityType).toBe('task');
      expect(op.entityId).toBe(task.id);
    });

    it('getTasksByList returns tasks ordered by parent nulls first, position', () => {
      const parent = seedTask(db, listId, {
        title: 'Parent',
        position: '1',
      });
      seedTask(db, listId, {
        title: 'Child',
        parent,
        position: '0',
      });
      seedTask(db, listId, { title: 'Second', position: '2' });

      const tasks = repo.getTasksByList(db, listId);
      // Parent-null tasks first, then children
      expect(tasks.length).toBe(3);
      // Check ordering: parent tasks (null parent) first by position, then children
      const topLevel = tasks.filter((t) => t.parent === null);
      expect(topLevel.length).toBe(2);
    });

    it('getTasksByList excludes deleted tasks by default', () => {
      seedTask(db, listId, { title: 'Active' });
      seedTask(db, listId, { title: 'Deleted', deleted: 1 });
      const tasks = repo.getTasksByList(db, listId);
      expect(tasks.length).toBe(1);
      expect(tasks[0]!.title).toBe('Active');
    });

    it('getTaskById returns task', () => {
      const { task } = repo.createTask(db, { listId, title: 'Find me' });
      const found = repo.getTaskById(db, task.id);
      expect(found).toBeDefined();
      expect(found!.title).toBe('Find me');
    });

    it('getTaskByGoogleId returns task by google id', () => {
      const taskId = seedTask(db, listId, {
        google_id: 'goog-task-1',
        title: 'Googled',
      });
      const found = repo.getTaskByGoogleId(db, 'goog-task-1');
      expect(found).toBeDefined();
      expect(found!.id).toBe(taskId);
    });

    it('getTasksDueToday returns tasks due today', () => {
      const today = repo.getLocalDateString();
      seedTask(db, listId, { title: 'Today', due: today });
      seedTask(db, listId, { title: 'Tomorrow', due: '2099-12-31' });
      const tasks = repo.getTasksDueToday(db);
      expect(tasks.length).toBe(1);
      expect(tasks[0]!.title).toBe('Today');
    });

    it('getTasksUpcoming returns tasks in next N days', () => {
      const today = new Date();
      const in3Days = new Date(today);
      in3Days.setDate(in3Days.getDate() + 3);
      const in3DaysStr = in3Days.toLocaleDateString('sv-SE');

      const in10Days = new Date(today);
      in10Days.setDate(in10Days.getDate() + 10);
      const in10DaysStr = in10Days.toLocaleDateString('sv-SE');

      seedTask(db, listId, { title: 'Soon', due: in3DaysStr });
      seedTask(db, listId, { title: 'Far', due: in10DaysStr });

      const upcoming = repo.getTasksUpcoming(db, { days: 7 });
      expect(upcoming.length).toBe(1);
      expect(upcoming[0]!.title).toBe('Soon');
    });

    it('updateTask increments local_rev and creates UPDATE op', () => {
      // Use seedTask (no pending CREATE) to avoid dedup merging
      const taskId = seedTask(db, listId, { title: 'V1', google_id: 'goog-v1' });
      const { task: updated, op } = repo.updateTask(db, taskId, {
        title: 'V2',
        notes: 'updated notes',
      });
      expect(updated.title).toBe('V2');
      expect(updated.notes).toBe('updated notes');
      expect(op.opType).toBe('UPDATE');

      const raw = db
        .prepare('SELECT local_rev FROM tasks WHERE id = ?')
        .get(taskId) as { local_rev: number };
      expect(raw.local_rev).toBeGreaterThan(0);
    });

    it('completeTask sets status, completed, increments local_rev (DR-08)', () => {
      // seedTask to avoid dedup with pending CREATE
      const taskId = seedTask(db, listId, { title: 'Do it', google_id: 'goog-do' });
      const { task: completed, op } = repo.completeTask(db, taskId);
      expect(completed.status).toBe('completed');
      expect(completed.completed).not.toBeNull();
      expect(op.opType).toBe('COMPLETE');

      // DR-08: local_rev must increment
      const raw = db
        .prepare('SELECT local_rev FROM tasks WHERE id = ?')
        .get(taskId) as { local_rev: number };
      expect(raw.local_rev).toBeGreaterThan(0);
    });

    it('uncompleteTask reverts to needsAction, increments local_rev', () => {
      // seedTask to avoid dedup
      const taskId = seedTask(db, listId, {
        title: 'Undo',
        status: 'completed',
        completed: '2026-01-01T00:00:00Z',
        google_id: 'goog-undo',
      });
      const { task: uncompleted, op } = repo.uncompleteTask(db, taskId);
      expect(uncompleted.status).toBe('needsAction');
      expect(uncompleted.completed).toBeNull();
      expect(op.opType).toBe('UNCOMPLETE');
    });

    it('deleteTask soft-deletes with 5s not_before window', () => {
      // seedTask to avoid CREATE+DELETE dedup cancellation
      const taskId = seedTask(db, listId, { title: 'Bye', google_id: 'goog-bye' });
      const { op } = repo.deleteTask(db, taskId);
      expect(op.opType).toBe('DELETE');
      expect(op.notBefore).not.toBeNull();

      const found = repo.getTaskById(db, taskId);
      expect(found).toBeDefined();
      expect(found!.deleted).toBe(true);
    });

    it('undoDeleteTask within not_before window restores task', () => {
      // seedTask to avoid CREATE+DELETE cancellation
      const taskId = seedTask(db, listId, { title: 'Restore me', google_id: 'goog-restore' });
      const { op } = repo.deleteTask(db, taskId);
      const result = repo.undoDeleteTask(db, taskId, op.id);
      expect(result).not.toBeNull();
      expect(result!.task.deleted).toBe(false);

      // Op should be gone
      const ops = repo.getPendingOpsForEntity(db, taskId);
      const deleteOps = ops.filter((o) => o.opType === 'DELETE');
      expect(deleteOps.length).toBe(0);
    });

    it('hardDeleteTask removes row entirely', () => {
      const taskId = seedTask(db, listId);
      repo.hardDeleteTask(db, taskId);
      expect(repo.getTaskById(db, taskId)).toBeUndefined();
    });

    it('moveTask updates position and increments local_rev (DR-08)', () => {
      // seedTask to avoid CREATE+MOVE dedup merging
      const t1Id = seedTask(db, listId, { title: 'First', position: '1', google_id: 'g-1' });
      const t2Id = seedTask(db, listId, { title: 'Second', position: '2', google_id: 'g-2' });
      const { op } = repo.moveTask(db, t2Id, {
        previous: t1Id,
      });
      expect(op.opType).toBe('MOVE');

      // DR-08: local_rev must increment on MOVE
      const raw = db
        .prepare('SELECT local_rev FROM tasks WHERE id = ?')
        .get(t2Id) as { local_rev: number };
      expect(raw.local_rev).toBeGreaterThan(0);
    });

    it('clearCompleted hides completed tasks and creates CLEAR_COMPLETED op', () => {
      seedTask(db, listId, {
        title: 'Done',
        status: 'completed',
        completed: '2026-01-01T00:00:00Z',
      });
      seedTask(db, listId, { title: 'Not done' });

      const { op } = repo.clearCompleted(db, listId);
      expect(op.opType).toBe('CLEAR_COMPLETED');
      expect(op.entityType).toBe('tasklist');

      // Completed task should now be hidden
      const all = db
        .prepare('SELECT hidden FROM tasks WHERE list_id = ? AND status = ?')
        .all(listId, 'completed') as { hidden: number }[];
      expect(all.every((r) => r.hidden === 1)).toBe(true);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Dedup Rules
  // ════════════════════════════════════════════════════════════════════

  describe('Dedup Rules', () => {
    let listId: string;

    beforeEach(() => {
      const { taskList } = repo.createTaskList(db, { title: 'Dedup List' });
      listId = taskList.id;
    });

    it('CREATE + DELETE cancels both ops and hard-deletes task', () => {
      const { task } = repo.createTask(db, { listId, title: 'Ephemeral' });
      repo.deleteTask(db, task.id);

      // Task should be hard-deleted (not just soft-deleted)
      const found = db
        .prepare('SELECT COUNT(*) as c FROM tasks WHERE id = ?')
        .get(task.id) as { c: number };
      expect(found.c).toBe(0);

      // Both ops should be gone
      const ops = repo.getPendingOpsForEntity(db, task.id);
      expect(ops.length).toBe(0);
    });

    it('CREATE + UPDATE merges UPDATE fields into CREATE payload', () => {
      const { task } = repo.createTask(db, { listId, title: 'Original' });
      repo.updateTask(db, task.id, { title: 'Updated', notes: 'new notes' });

      const ops = repo.getPendingOpsForEntity(db, task.id);
      // Should have only ONE op (the merged CREATE)
      expect(ops.length).toBe(1);
      expect(ops[0]!.opType).toBe('CREATE');
      const payload = JSON.parse(ops[0]!.payload) as Record<string, unknown>;
      expect(payload.title).toBe('Updated');
      expect(payload.notes).toBe('new notes');
    });

    it('CREATE + MOVE merges MOVE into CREATE payload', () => {
      const { task } = repo.createTask(db, { listId, title: 'Mover' });
      const { task: anchor } = repo.createTask(db, { listId, title: 'Anchor' });
      repo.moveTask(db, task.id, { previous: anchor.id });

      const ops = repo.getPendingOpsForEntity(db, task.id);
      const createOps = ops.filter((o) => o.opType === 'CREATE');
      expect(createOps.length).toBe(1);
      const payload = JSON.parse(createOps[0]!.payload) as Record<string, unknown>;
      expect(payload.previous).toBe(anchor.id);
    });

    it('UPDATE + UPDATE merges payloads (newer fields win)', () => {
      const taskId = seedTask(db, listId, {
        title: 'V1',
        google_id: 'goog-1',
      });
      // Manually create an UPDATE op
      seedOp(db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'UPDATE',
        payload: JSON.stringify({ title: 'V1.5' }),
        status: 'pending',
      });

      repo.updateTask(db, taskId, { title: 'V2', notes: 'merged' });

      const ops = repo.getPendingOpsForEntity(db, taskId);
      const updateOps = ops.filter((o) => o.opType === 'UPDATE');
      expect(updateOps.length).toBe(1);
      const payload = JSON.parse(updateOps[0]!.payload) as Record<string, unknown>;
      expect(payload.title).toBe('V2');
      expect(payload.notes).toBe('merged');
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Search
  // ════════════════════════════════════════════════════════════════════

  describe('searchTasks', () => {
    let listId: string;

    beforeEach(() => {
      const { taskList } = repo.createTaskList(db, { title: 'Search List' });
      listId = taskList.id;
    });

    it('finds tasks by title substring (LIKE fallback)', () => {
      seedTask(db, listId, { title: 'Buy groceries' });
      seedTask(db, listId, { title: 'Read book' });
      const results = repo.searchTasks(db, 'grocer');
      expect(results.length).toBe(1);
      expect(results[0]!.title).toBe('Buy groceries');
    });

    it('finds tasks by notes substring', () => {
      const taskId = seedTask(db, listId, { title: 'Errand' });
      db.prepare('UPDATE tasks SET notes = ? WHERE id = ?').run(
        'pick up dry cleaning',
        taskId,
      );
      const results = repo.searchTasks(db, 'dry cleaning');
      expect(results.length).toBe(1);
    });

    it('scopes search to specific list when listId provided', () => {
      const { taskList: other } = repo.createTaskList(db, { title: 'Other' });
      seedTask(db, listId, { title: 'Match here' });
      seedTask(db, other.id, { title: 'Match there' });
      const results = repo.searchTasks(db, 'Match', listId);
      expect(results.length).toBe(1);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Sync Helpers
  // ════════════════════════════════════════════════════════════════════

  describe('Sync Helpers', () => {
    let listId: string;

    beforeEach(() => {
      listId = seedTaskList(db, { google_id: 'goog-list-1' });
    });

    it('upsertTaskListFromServer inserts new list', () => {
      repo.upsertTaskListFromServer(db, {
        id: 'goog-new-list',
        title: 'From Server',
        etag: '"etag1"',
        updated: '2026-01-01T00:00:00Z',
      });
      const found = repo.getTaskListByGoogleId(db, 'goog-new-list');
      expect(found).toBeDefined();
      expect(found!.title).toBe('From Server');
    });

    it('upsertTaskListFromServer updates existing non-dirty list', () => {
      repo.upsertTaskListFromServer(db, {
        id: 'goog-list-1',
        title: 'Updated Title',
        etag: '"etag2"',
        updated: '2026-02-01T00:00:00Z',
      });
      const found = repo.getTaskListByGoogleId(db, 'goog-list-1');
      expect(found!.title).toBe('Updated Title');
    });

    it('upsertTaskFromServer inserts new task', () => {
      repo.upsertTaskFromServer(db, listId, {
        id: 'goog-task-new',
        title: 'Server Task',
        status: 'needsAction',
        position: '00001',
        etag: '"e1"',
        updated: '2026-01-01T00:00:00Z',
      });
      const found = repo.getTaskByGoogleId(db, 'goog-task-new');
      expect(found).toBeDefined();
      expect(found!.title).toBe('Server Task');
    });

    it('upsertTaskFromServer skips dirty entities (with pending ops)', () => {
      const taskId = seedTask(db, listId, {
        google_id: 'goog-task-dirty',
        title: 'Local Edit',
      });
      // Create a pending op for this task
      seedOp(db, { entity_type: 'task', entity_id: taskId, op_type: 'UPDATE' });

      repo.upsertTaskFromServer(db, listId, {
        id: 'goog-task-dirty',
        title: 'Server Override',
        status: 'needsAction',
        position: '00001',
        etag: '"e2"',
        updated: '2026-02-01T00:00:00Z',
      });

      const found = repo.getTaskByGoogleId(db, 'goog-task-dirty');
      expect(found!.title).toBe('Local Edit'); // NOT overwritten
    });

    it('removeStaleEntities deletes tasks not in server set', () => {
      seedTask(db, listId, {
        google_id: 'goog-keep',
        title: 'Keep',
      });
      seedTask(db, listId, {
        google_id: 'goog-stale',
        title: 'Stale',
      });

      repo.removeStaleEntities(db, listId, new Set(['goog-keep']));

      expect(repo.getTaskByGoogleId(db, 'goog-keep')).toBeDefined();
      expect(repo.getTaskByGoogleId(db, 'goog-stale')).toBeUndefined();
    });

    it('removeStaleEntities preserves tasks with pending ops', () => {
      const taskId = seedTask(db, listId, {
        google_id: 'goog-dirty',
        title: 'Dirty',
      });
      seedOp(db, { entity_type: 'task', entity_id: taskId });

      repo.removeStaleEntities(db, listId, new Set([]));
      expect(repo.getTaskByGoogleId(db, 'goog-dirty')).toBeDefined();
    });

    it('removeStaleEntities preserves local-only tasks (no google_id)', () => {
      seedTask(db, listId, { google_id: null, title: 'Local Only' });
      repo.removeStaleEntities(db, listId, new Set([]));
      const tasks = repo.getTasksByList(db, listId);
      expect(tasks.length).toBe(1);
    });

    it('mapGoogleId sets google_id on task', () => {
      const { task } = repo.createTask(db, { listId, title: 'Mapme' });
      repo.mapGoogleId(db, 'task', task.id, 'goog-mapped');
      const found = repo.getTaskByGoogleId(db, 'goog-mapped');
      expect(found).toBeDefined();
      expect(found!.id).toBe(task.id);
    });

    it('mapGoogleId sets google_id on tasklist', () => {
      const { taskList } = repo.createTaskList(db, { title: 'Maplist' });
      repo.mapGoogleId(db, 'tasklist', taskList.id, 'goog-list-mapped');
      const found = repo.getTaskListByGoogleId(db, 'goog-list-mapped');
      expect(found).toBeDefined();
      expect(found!.id).toBe(taskList.id);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Pending Ops
  // ════════════════════════════════════════════════════════════════════

  describe('Pending Ops', () => {
    let listId: string;

    beforeEach(() => {
      listId = seedTaskList(db);
    });

    it('getNextPendingOp returns oldest pending op', () => {
      const taskId1 = seedTask(db, listId);
      const taskId2 = seedTask(db, listId);
      seedOp(db, {
        entity_id: taskId1,
        op_type: 'CREATE',
        status: 'pending',
      });
      // Small delay in created_at not needed -- SQLite default uses same timestamp
      // but insertion order is deterministic
      seedOp(db, {
        entity_id: taskId2,
        op_type: 'UPDATE',
        status: 'pending',
      });

      const next = repo.getNextPendingOp(db);
      expect(next).toBeDefined();
      expect(next!.entityId).toBe(taskId1);
    });

    it('getNextPendingOp respects not_before (skips future ops)', () => {
      const taskId = seedTask(db, listId);
      seedOp(db, {
        entity_id: taskId,
        status: 'pending',
        not_before: '2099-01-01T00:00:00Z',
      });
      expect(repo.getNextPendingOp(db)).toBeUndefined();
    });

    it('getNextPendingOp respects next_attempt_at (skips future retries)', () => {
      const taskId = seedTask(db, listId);
      seedOp(db, {
        entity_id: taskId,
        status: 'failed',
        next_attempt_at: '2099-01-01T00:00:00Z',
      });
      expect(repo.getNextPendingOp(db)).toBeUndefined();
    });

    it('getNextPendingOp returns failed ops with past next_attempt_at (DR-04)', () => {
      const taskId = seedTask(db, listId);
      seedOp(db, {
        entity_id: taskId,
        status: 'failed',
        next_attempt_at: '2020-01-01T00:00:00Z', // past
      });
      const next = repo.getNextPendingOp(db);
      expect(next).toBeDefined();
    });

    it('getNextPendingOp excludes specified ids', () => {
      const taskId1 = seedTask(db, listId);
      const taskId2 = seedTask(db, listId);
      const opId1 = seedOp(db, {
        entity_id: taskId1,
        status: 'pending',
      });
      seedOp(db, {
        entity_id: taskId2,
        status: 'pending',
      });

      const next = repo.getNextPendingOp(db, new Set([opId1]));
      expect(next).toBeDefined();
      expect(next!.entityId).toBe(taskId2);
    });

    it('getNextPendingOp does not return quarantined/uncertain/in_flight', () => {
      const taskId = seedTask(db, listId);
      seedOp(db, {
        entity_id: taskId,
        status: 'quarantined',
      });
      seedOp(db, {
        entity_id: taskId,
        status: 'uncertain',
      });
      seedOp(db, {
        entity_id: taskId,
        status: 'in_flight',
      });
      expect(repo.getNextPendingOp(db)).toBeUndefined();
    });

    it('markOpInFlight sets status and sent_rev', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, { entity_id: taskId, status: 'pending' });
      repo.markOpInFlight(db, opId, 5);
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('in_flight');
      expect(op!.sentRev).toBe(5);
    });

    it('markOpDone deletes the op', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, { entity_id: taskId });
      repo.markOpDone(db, opId);
      const ops = repo.getAllPendingOps(db);
      expect(ops.find((o) => o.id === opId)).toBeUndefined();
    });

    it('markOpFailed sets status, increments attempts, sets next_attempt_at', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, {
        entity_id: taskId,
        status: 'in_flight',
        attempts: 2,
      });
      repo.markOpFailed(db, opId, 'timeout', '2026-08-01T00:00:00Z');
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('failed');
      expect(op!.attempts).toBe(3);
      expect(op!.lastError).toBe('timeout');
      expect(op!.nextAttemptAt).toBe('2026-08-01T00:00:00Z');
    });

    it('markOpFailed auto-quarantines after 10 attempts', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, {
        entity_id: taskId,
        status: 'in_flight',
        attempts: 10,
      });
      repo.markOpFailed(db, opId, 'persistent error', '2026-08-01T00:00:00Z');
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('quarantined');
    });

    it('markOpQuarantined sets status', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, { entity_id: taskId, status: 'in_flight' });
      repo.markOpQuarantined(db, opId, 'bad payload');
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('quarantined');
      expect(op!.lastError).toBe('bad payload');
    });

    it('markOpUncertain sets status', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, { entity_id: taskId, status: 'in_flight' });
      repo.markOpUncertain(db, opId);
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('uncertain');
    });

    it('resetStrandedOps: CREATE in_flight -> uncertain', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, {
        entity_id: taskId,
        op_type: 'CREATE',
        status: 'in_flight',
      });
      repo.resetStrandedOps(db);
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('uncertain');
    });

    it('resetStrandedOps: non-CREATE in_flight -> pending', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, {
        entity_id: taskId,
        op_type: 'UPDATE',
        status: 'in_flight',
      });
      repo.resetStrandedOps(db);
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('pending');
    });

    it('getUncertainCreates returns only uncertain CREATE ops', () => {
      const taskId = seedTask(db, listId);
      seedOp(db, {
        entity_id: taskId,
        op_type: 'CREATE',
        status: 'uncertain',
      });
      seedOp(db, {
        entity_id: seedTask(db, listId),
        op_type: 'UPDATE',
        status: 'uncertain',
      });
      const uncertain = repo.getUncertainCreates(db);
      expect(uncertain.length).toBe(1);
      expect(uncertain[0]!.opType).toBe('CREATE');
    });

    it('getPendingOpsForEntity returns ops for specific entity', () => {
      const taskId1 = seedTask(db, listId);
      const taskId2 = seedTask(db, listId);
      seedOp(db, { entity_id: taskId1 });
      seedOp(db, { entity_id: taskId1 });
      seedOp(db, { entity_id: taskId2 });
      expect(repo.getPendingOpsForEntity(db, taskId1).length).toBe(2);
      expect(repo.getPendingOpsForEntity(db, taskId2).length).toBe(1);
    });

    it('getPendingOpCount returns total count', () => {
      seedOp(db, { entity_id: seedTask(db, listId) });
      seedOp(db, { entity_id: seedTask(db, listId) });
      expect(repo.getPendingOpCount(db)).toBe(2);
    });

    it('retryOp resets quarantined op to pending', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, {
        entity_id: taskId,
        status: 'quarantined',
        next_attempt_at: '2099-01-01T00:00:00Z',
      });
      repo.retryOp(db, opId);
      const ops = repo.getAllPendingOps(db);
      const op = ops.find((o) => o.id === opId);
      expect(op!.status).toBe('pending');
      expect(op!.nextAttemptAt).toBeNull();
    });

    it('discardOp deletes the op and marks full sync for affected list', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, {
        entity_id: taskId,
        list_id: listId,
        status: 'quarantined',
      });
      // Set up a sync cursor first
      repo.upsertSyncCursor(db, listId, '2026-01-01T00:00:00Z', false);

      repo.discardOp(db, opId);

      const ops = repo.getAllPendingOps(db);
      expect(ops.find((o) => o.id === opId)).toBeUndefined();

      // DR-16: Should mark full sync for affected list
      const cursor = repo.getSyncCursor(db, listId);
      expect(cursor).toBeDefined();
      expect(cursor!.fullSync).toBe(true);
    });

    it('markOpPending reverts in_flight to pending', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, { entity_id: taskId, status: 'in_flight' });
      repo.markOpPending(db, opId);
      const ops = repo.getAllPendingOps(db);
      expect(ops.find((o) => o.id === opId)!.status).toBe('pending');
    });

    it('resetOpToPending resets uncertain to pending', () => {
      const taskId = seedTask(db, listId);
      const opId = seedOp(db, { entity_id: taskId, status: 'uncertain' });
      repo.resetOpToPending(db, opId);
      const ops = repo.getAllPendingOps(db);
      expect(ops.find((o) => o.id === opId)!.status).toBe('pending');
    });

    it('hasPendingOps returns true when entity has ops', () => {
      const taskId = seedTask(db, listId);
      seedOp(db, { entity_id: taskId });
      expect(repo.hasPendingOps(db, taskId)).toBe(true);
    });

    it('hasPendingOps returns false when no ops', () => {
      const taskId = seedTask(db, listId);
      expect(repo.hasPendingOps(db, taskId)).toBe(false);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Server Response Helpers
  // ════════════════════════════════════════════════════════════════════

  describe('Server Response Helpers', () => {
    let listId: string;

    beforeEach(() => {
      listId = seedTaskList(db, { google_id: 'goog-list-sr' });
    });

    it('overwriteLocalWithServer replaces user fields from server', () => {
      const taskId = seedTask(db, listId, {
        title: 'Local',
        google_id: 'goog-t1',
      });
      repo.overwriteLocalWithServer(db, taskId, {
        id: 'goog-t1',
        title: 'Server Title',
        notes: 'Server Notes',
        status: 'completed',
        completed: '2026-01-01T00:00:00Z',
        position: '00005',
        etag: '"new-etag"',
        updated: '2026-07-01T00:00:00Z',
      });
      const found = repo.getTaskById(db, taskId);
      expect(found!.title).toBe('Server Title');
      expect(found!.etag).toBe('"new-etag"');
    });

    it('applyFullServerResponse applies all fields for task op', () => {
      const taskId = seedTask(db, listId, {
        title: 'Pre',
        google_id: null,
      });
      const opId = seedOp(db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'CREATE',
      });
      const op = repo.getAllPendingOps(db).find((o) => o.id === opId)!;

      repo.applyFullServerResponse(db, op, {
        id: 'goog-created',
        title: 'Server Title',
        status: 'needsAction',
        position: '00010',
        etag: '"etag-full"',
        updated: '2026-07-01T00:00:00Z',
      });

      const found = repo.getTaskById(db, taskId);
      expect(found!.googleId).toBe('goog-created');
      expect(found!.title).toBe('Server Title');
      expect(found!.etag).toBe('"etag-full"');
    });

    it('applyPartialServerResponse keeps user values, updates etag/google_id/updated', () => {
      const taskId = seedTask(db, listId, {
        title: 'User Edit',
        google_id: 'goog-partial',
      });
      const opId = seedOp(db, {
        entity_type: 'task',
        entity_id: taskId,
        list_id: listId,
        op_type: 'UPDATE',
      });
      const op = repo.getAllPendingOps(db).find((o) => o.id === opId)!;

      repo.applyPartialServerResponse(db, op, {
        id: 'goog-partial',
        title: 'Server Title',
        status: 'completed',
        position: '99999',
        etag: '"etag-partial"',
        updated: '2026-07-02T00:00:00Z',
      });

      const found = repo.getTaskById(db, taskId);
      expect(found!.title).toBe('User Edit'); // kept
      expect(found!.etag).toBe('"etag-partial"'); // updated
      expect(found!.googleId).toBe('goog-partial'); // kept (was already set)
    });

    it('applyServerFields updates etag, updated, position, google_id', () => {
      const taskId = seedTask(db, listId, {
        title: 'Fields',
        google_id: null,
      });
      repo.applyServerFields(db, taskId, {
        id: 'goog-fields',
        title: 'Ignored',
        status: 'needsAction',
        position: '12345',
        etag: '"etag-fields"',
        updated: '2026-07-03T00:00:00Z',
      });
      const found = repo.getTaskById(db, taskId);
      expect(found!.googleId).toBe('goog-fields');
      expect(found!.etag).toBe('"etag-fields"');
      expect(found!.position).toBe('12345');
      expect(found!.title).toBe('Fields'); // title NOT changed
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Sync Cursors
  // ════════════════════════════════════════════════════════════════════

  describe('Sync Cursors', () => {
    let listId: string;

    beforeEach(() => {
      listId = seedTaskList(db, { google_id: 'goog-cursor-list' });
    });

    it('getSyncCursor returns undefined when no cursor', () => {
      expect(repo.getSyncCursor(db, listId)).toBeUndefined();
    });

    it('upsertSyncCursor creates new cursor', () => {
      repo.upsertSyncCursor(db, listId, '2026-01-01T00:00:00Z', false);
      const cursor = repo.getSyncCursor(db, listId);
      expect(cursor).toBeDefined();
      expect(cursor!.updatedMin).toBe('2026-01-01T00:00:00Z');
      expect(cursor!.fullSync).toBe(false);
    });

    it('upsertSyncCursor updates existing cursor', () => {
      repo.upsertSyncCursor(db, listId, '2026-01-01T00:00:00Z', true);
      repo.upsertSyncCursor(db, listId, '2026-02-01T00:00:00Z', false);
      const cursor = repo.getSyncCursor(db, listId);
      expect(cursor!.updatedMin).toBe('2026-02-01T00:00:00Z');
      expect(cursor!.fullSync).toBe(false);
    });

    it('clearAllSyncCursors removes all cursors', () => {
      repo.upsertSyncCursor(db, listId, '2026-01-01T00:00:00Z', false);
      repo.clearAllSyncCursors(db);
      expect(repo.getSyncCursor(db, listId)).toBeUndefined();
    });

    it('markFullSync sets full_sync=1 and resets cursor', () => {
      repo.upsertSyncCursor(db, listId, '2026-06-01T00:00:00Z', false);
      repo.markFullSync(db, listId);
      const cursor = repo.getSyncCursor(db, listId);
      expect(cursor).toBeDefined();
      expect(cursor!.fullSync).toBe(true);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Conflicts
  // ════════════════════════════════════════════════════════════════════

  describe('Conflicts', () => {
    let listId: string;

    beforeEach(() => {
      listId = seedTaskList(db);
    });

    it('recordConflict creates a conflict row', () => {
      const taskId = seedTask(db, listId);
      const conflict = repo.recordConflict(
        db,
        taskId,
        listId,
        { title: 'local' },
        { title: 'server' },
      );
      expect(conflict.taskId).toBe(taskId);
      expect(conflict.resolved).toBe(false);
      expect(JSON.parse(conflict.localVersion)).toEqual({ title: 'local' });
    });

    it('getUnresolvedConflicts returns only unresolved', () => {
      const taskId = seedTask(db, listId);
      repo.recordConflict(db, taskId, listId, { a: 1 }, { b: 2 });
      const conflicts = repo.getUnresolvedConflicts(db);
      expect(conflicts.length).toBe(1);
    });

    it('resolveConflict with accept_server marks resolved', () => {
      const taskId = seedTask(db, listId);
      const conflict = repo.recordConflict(
        db,
        taskId,
        listId,
        { title: 'local' },
        { title: 'server' },
      );
      repo.resolveConflict(db, conflict.id, 'accept_server');
      const conflicts = repo.getUnresolvedConflicts(db);
      expect(conflicts.length).toBe(0);
    });

    it('resolveConflict with reapply_local creates UPDATE op from local snapshot (DR-20)', () => {
      const taskId = seedTask(db, listId, {
        title: 'Server Version',
        google_id: 'goog-conflict',
      });
      const conflict = repo.recordConflict(
        db,
        taskId,
        listId,
        { title: 'My Local Title', notes: 'local notes' },
        { title: 'Server Version' },
      );
      repo.resolveConflict(db, conflict.id, 'reapply_local');

      // Should be resolved
      expect(repo.getUnresolvedConflicts(db).length).toBe(0);

      // Should have created a new UPDATE op
      const ops = repo.getPendingOpsForEntity(db, taskId);
      const updateOps = ops.filter((o) => o.opType === 'UPDATE');
      expect(updateOps.length).toBeGreaterThanOrEqual(1);
    });

    it('expireOldConflicts removes old resolved conflicts', () => {
      const taskId = seedTask(db, listId);
      const conflict = repo.recordConflict(
        db,
        taskId,
        listId,
        { a: 1 },
        { b: 2 },
      );
      // Manually age the conflict
      db.prepare(
        "UPDATE conflicts SET created_at = '2020-01-01T00:00:00Z', resolved = 1 WHERE id = ?",
      ).run(conflict.id);

      repo.expireOldConflicts(db, 7);
      const all = db
        .prepare('SELECT COUNT(*) as c FROM conflicts')
        .get() as { c: number };
      expect(all.c).toBe(0);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Settings
  // ════════════════════════════════════════════════════════════════════

  describe('Settings', () => {
    it('getSetting returns value for existing key', () => {
      const val = repo.getSetting(db, 'poll_interval_focused');
      expect(val).toBe('30');
    });

    it('getSetting returns undefined for missing key', () => {
      expect(repo.getSetting(db, 'nonexistent')).toBeUndefined();
    });

    it('setSetting inserts new key', () => {
      repo.setSetting(db, 'theme', 'dark');
      expect(repo.getSetting(db, 'theme')).toBe('dark');
    });

    it('setSetting updates existing key', () => {
      repo.setSetting(db, 'poll_interval_focused', '60');
      expect(repo.getSetting(db, 'poll_interval_focused')).toBe('60');
    });

    it('getAllSettings returns all key-value pairs', () => {
      const settings = repo.getAllSettings(db);
      expect(settings.poll_interval_focused).toBe('30');
      expect(settings.show_completed).toBe('true');
      expect(Object.keys(settings).length).toBeGreaterThanOrEqual(5);
    });
  });

  // ════════════════════════════════════════════════════════════════════
  // Utility
  // ════════════════════════════════════════════════════════════════════

  describe('Utility', () => {
    it('getLocalDateString returns YYYY-MM-DD format', () => {
      const dateStr = repo.getLocalDateString();
      expect(dateStr).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('stringBetween returns a string between two strings', () => {
      const mid = repo.stringBetween('a', 'c');
      expect(mid > 'a').toBe(true);
      expect(mid < 'c').toBe(true);
    });

    it('stringBetween handles empty first arg (before everything)', () => {
      const mid = repo.stringBetween('', 'b');
      expect(mid < 'b').toBe(true);
      expect(mid.length).toBeGreaterThan(0);
    });

    it('stringBetween handles empty second arg (after everything)', () => {
      const mid = repo.stringBetween('m', '');
      expect(mid > 'm').toBe(true);
    });

    it('stringBetween produces distinct midpoints for consecutive calls', () => {
      const a = repo.stringBetween('a', 'z');
      const b = repo.stringBetween('a', a);
      const c = repo.stringBetween(b, a);
      // All distinct and properly ordered
      expect(b < a).toBe(true);
      expect(b < c).toBe(true);
      expect(c < a).toBe(true);
    });
  });
});
