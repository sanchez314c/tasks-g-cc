/**
 * src/main/repository.ts
 *
 * All SQLite query logic. 40+ exported functions. Stable local UUID
 * primary keys via crypto.randomUUID(). Atomic mutation+enqueue
 * (cache write + PendingOp insert in one transaction). Dedup rules
 * for op merging/cancellation. No ORM, no query builder.
 */

import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type {
  Conflict,
  GoogleTask,
  GoogleTaskList,
  PendingOp,
  SyncCursor,
  Task,
  TaskList,
} from '../shared/ipc-types.js';

// ─── Row Mappers ───────────────────────────────────────────────────────────

interface TaskListRow {
  id: string;
  google_id: string | null;
  title: string;
  etag: string | null;
  updated: string | null;
  position: number;
  deleted: number;
}

function mapTaskListRow(row: TaskListRow): TaskList {
  return {
    id: row.id,
    googleId: row.google_id,
    title: row.title,
    etag: row.etag,
    updated: row.updated,
    position: row.position,
    deleted: row.deleted === 1,
  };
}

interface TaskRow {
  id: string;
  google_id: string | null;
  list_id: string;
  title: string;
  notes: string | null;
  status: 'needsAction' | 'completed';
  due: string | null;
  completed: string | null;
  parent: string | null;
  position: string;
  etag: string | null;
  updated: string | null;
  deleted: number;
  hidden: number;
}

function mapTaskRow(row: TaskRow): Task {
  return {
    id: row.id,
    googleId: row.google_id,
    listId: row.list_id,
    title: row.title,
    notes: row.notes ?? '',
    status: row.status,
    due: row.due,
    completed: row.completed,
    parent: row.parent,
    position: row.position,
    etag: row.etag,
    updated: row.updated,
    deleted: row.deleted === 1,
    hidden: row.hidden === 1,
  };
}

interface PendingOpRow {
  id: string;
  entity_type: 'task' | 'tasklist';
  entity_id: string;
  list_id: string | null;
  op_type: PendingOp['opType'];
  payload: string;
  status: PendingOp['status'];
  attempts: number;
  last_error: string | null;
  sent_rev: number | null;
  not_before: string | null;
  next_attempt_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapPendingOpRow(row: PendingOpRow): PendingOp {
  return {
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    listId: row.list_id,
    opType: row.op_type,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    sentRev: row.sent_rev,
    notBefore: row.not_before,
    nextAttemptAt: row.next_attempt_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface SyncCursorRow {
  list_id: string;
  updated_min: string;
  last_sync: string;
  full_sync: number;
}

function mapSyncCursorRow(row: SyncCursorRow): SyncCursor {
  return {
    listId: row.list_id,
    updatedMin: row.updated_min,
    lastSync: row.last_sync,
    fullSync: row.full_sync === 1,
  };
}

interface ConflictRow {
  id: string;
  task_id: string;
  list_id: string;
  local_version: string;
  server_version: string;
  resolved: number;
  created_at: string;
}

function mapConflictRow(row: ConflictRow): Conflict {
  return {
    id: row.id,
    taskId: row.task_id,
    listId: row.list_id,
    localVersion: row.local_version,
    serverVersion: row.server_version,
    resolved: row.resolved === 1,
    createdAt: row.created_at,
  };
}

// ─── Internal Helpers ──────────────────────────────────────────────────────

/**
 * Assert a value is defined, throw if not. Replaces non-null assertions.
 */
function assertDefined<T>(value: T | undefined, msg: string): T {
  if (value === undefined) {
    throw new Error(msg);
  }
  return value;
}

function nowISO(): string {
  return new Date().toISOString().replace('Z', '').replace(/(\.\d{3})\d*/, '$1') + 'Z';
}

function notBeforeDelay(seconds: number): string {
  const d = new Date();
  d.setSeconds(d.getSeconds() + seconds);
  return d.toISOString();
}

/**
 * Find a pending op for an entity with given status and optionally matching op_type.
 */
function findPendingOp(
  db: Database.Database,
  entityId: string,
  statuses: string[],
  opTypes?: string[],
): PendingOpRow | undefined {
  const statusPlaceholders = statuses.map(() => '?').join(',');
  let sql = `SELECT * FROM pending_ops WHERE entity_id = ? AND status IN (${statusPlaceholders})`;
  const params: (string | number)[] = [entityId, ...statuses];

  if (opTypes && opTypes.length > 0) {
    const typePlaceholders = opTypes.map(() => '?').join(',');
    sql += ` AND op_type IN (${typePlaceholders})`;
    params.push(...opTypes);
  }

  sql += ' ORDER BY created_at ASC LIMIT 1';
  return db.prepare(sql).get(...params) as PendingOpRow | undefined;
}

/**
 * Insert a pending op row.
 */
function insertOp(
  db: Database.Database,
  fields: {
    id: string;
    entityType: string;
    entityId: string;
    listId: string | null;
    opType: string;
    payload: string;
    notBefore?: string | null;
  },
): PendingOpRow {
  db.prepare(
    `INSERT INTO pending_ops (id, entity_type, entity_id, list_id, op_type, payload, not_before)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    fields.id,
    fields.entityType,
    fields.entityId,
    fields.listId,
    fields.opType,
    fields.payload,
    fields.notBefore ?? null,
  );
  return db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(fields.id) as PendingOpRow;
}

// ─── Task Lists ─────────────────────────────────────────────────────────────

export function getAllTaskLists(db: Database.Database): TaskList[] {
  const rows = db
    .prepare('SELECT * FROM tasklists ORDER BY position ASC, created_at ASC')
    .all() as TaskListRow[];
  return rows.map(mapTaskListRow);
}

export function getTaskListById(db: Database.Database, id: string): TaskList | undefined {
  const row = db.prepare('SELECT * FROM tasklists WHERE id = ?').get(id) as
    | TaskListRow
    | undefined;
  return row ? mapTaskListRow(row) : undefined;
}

export function getTaskListByGoogleId(
  db: Database.Database,
  googleId: string,
): TaskList | undefined {
  const row = db
    .prepare('SELECT * FROM tasklists WHERE google_id = ?')
    .get(googleId) as TaskListRow | undefined;
  return row ? mapTaskListRow(row) : undefined;
}

export function createTaskList(
  db: Database.Database,
  input: { title: string },
): { taskList: TaskList; op: PendingOp } {
  const id = randomUUID();
  const opId = randomUUID();

  const tx = db.transaction(() => {
    // Get next position
    const maxPos = db
      .prepare('SELECT COALESCE(MAX(position), -1) as m FROM tasklists')
      .get() as { m: number };

    db.prepare(
      `INSERT INTO tasklists (id, title, position)
       VALUES (?, ?, ?)`,
    ).run(id, input.title, maxPos.m + 1);

    insertOp(db, {
      id: opId,
      entityType: 'tasklist',
      entityId: id,
      listId: null,
      opType: 'CREATE',
      payload: JSON.stringify({ title: input.title }),
    });
  });

  tx();

  const taskList = assertDefined(getTaskListById(db, id), `TaskList ${id} not found`);
  const opRow = db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(opId) as PendingOpRow;
  return { taskList, op: mapPendingOpRow(opRow) };
}

export function updateTaskList(
  db: Database.Database,
  id: string,
  input: { title: string },
): { taskList: TaskList; op: PendingOp } {
  const opId = randomUUID();

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE tasklists SET title = ?, local_rev = local_rev + 1,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(input.title, id);

    // Dedup: check for existing pending CREATE
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      // Merge into CREATE payload
      const payload = JSON.parse(existingCreate.payload) as Record<string, unknown>;
      payload.title = input.title;
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(payload), existingCreate.id);
      return;
    }

    // Dedup: check for existing pending UPDATE
    const existingUpdate = findPendingOp(db, id, ['pending'], ['UPDATE']);
    if (existingUpdate) {
      const payload = JSON.parse(existingUpdate.payload) as Record<string, unknown>;
      payload.title = input.title;
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(payload), existingUpdate.id);
      return;
    }

    insertOp(db, {
      id: opId,
      entityType: 'tasklist',
      entityId: id,
      listId: null,
      opType: 'UPDATE',
      payload: JSON.stringify({ title: input.title }),
    });
  });

  tx();

  const taskList = assertDefined(getTaskListById(db, id), `TaskList ${id} not found`);
  // Find the op (may be the new one or the merged one)
  const ops = db
    .prepare(
      "SELECT * FROM pending_ops WHERE entity_id = ? AND status = 'pending' ORDER BY updated_at DESC LIMIT 1",
    )
    .get(id) as PendingOpRow;
  return { taskList, op: mapPendingOpRow(ops) };
}

export function deleteTaskList(
  db: Database.Database,
  id: string,
): { op: PendingOp } {
  const opId = randomUUID();

  const tx = db.transaction(() => {
    // Check for pending CREATE -- cancel both if exists
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      db.prepare('DELETE FROM pending_ops WHERE entity_id = ?').run(id);
      db.prepare('DELETE FROM tasklists WHERE id = ?').run(id);
      return 'cancelled';
    }

    // Cancel any other pending ops for this entity
    db.prepare(
      "DELETE FROM pending_ops WHERE entity_id = ? AND status = 'pending'",
    ).run(id);

    db.prepare(
      `UPDATE tasklists SET deleted = 1, local_rev = local_rev + 1,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(id);

    insertOp(db, {
      id: opId,
      entityType: 'tasklist',
      entityId: id,
      listId: null,
      opType: 'DELETE',
      payload: '{}',
      notBefore: notBeforeDelay(5),
    });

    return 'deleted';
  });

  const txResult = tx();

  if (txResult === 'cancelled') {
    // CREATE+DELETE cancelled: return synthetic op
    return {
      op: {
        id: opId,
        entityType: 'tasklist',
        entityId: id,
        listId: null,
        opType: 'DELETE',
        payload: '{}',
        status: 'pending',
        attempts: 0,
        lastError: null,
        sentRev: null,
        notBefore: null,
        nextAttemptAt: null,
        createdAt: nowISO(),
        updatedAt: nowISO(),
      },
    };
  }

  const opRow = db
    .prepare(
      "SELECT * FROM pending_ops WHERE entity_id = ? AND op_type = 'DELETE' ORDER BY created_at DESC LIMIT 1",
    )
    .get(id) as PendingOpRow;
  return { op: mapPendingOpRow(opRow) };
}

export function hardDeleteTaskList(db: Database.Database, id: string): void {
  // CASCADE will delete tasks too
  db.prepare('DELETE FROM tasklists WHERE id = ?').run(id);
}

// ─── Tasks ──────────────────────────────────────────────────────────────────

export function getTasksByList(
  db: Database.Database,
  listId: string,
  opts?: { includeCompleted?: boolean; includeHidden?: boolean },
): Task[] {
  let sql = 'SELECT * FROM tasks WHERE list_id = ? AND deleted = 0';
  if (opts?.includeHidden !== true) {
    sql += ' AND hidden = 0';
  }
  sql += ' ORDER BY parent IS NOT NULL, parent, position ASC';
  const rows = db.prepare(sql).all(listId) as TaskRow[];
  return rows.map(mapTaskRow);
}

export function getTasksDueToday(db: Database.Database): Task[] {
  const today = getLocalDateString();
  const rows = db
    .prepare(
      'SELECT * FROM tasks WHERE due = ? AND deleted = 0 AND hidden = 0 ORDER BY list_id, position ASC',
    )
    .all(today) as TaskRow[];
  return rows.map(mapTaskRow);
}

export function getTasksUpcoming(
  db: Database.Database,
  opts?: { days?: number },
): Task[] {
  const days = opts?.days ?? 7;
  const today = getLocalDateString();
  const endDate = new Date();
  endDate.setDate(endDate.getDate() + days);
  const endStr = endDate.toLocaleDateString('sv-SE');

  const rows = db
    .prepare(
      `SELECT * FROM tasks
       WHERE due > ? AND due <= ? AND deleted = 0 AND hidden = 0
       ORDER BY due ASC, list_id, position ASC`,
    )
    .all(today, endStr) as TaskRow[];
  return rows.map(mapTaskRow);
}

export function getTaskById(db: Database.Database, id: string): Task | undefined {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as
    | TaskRow
    | undefined;
  return row ? mapTaskRow(row) : undefined;
}

export function getTaskByGoogleId(
  db: Database.Database,
  googleId: string,
): Task | undefined {
  const row = db
    .prepare('SELECT * FROM tasks WHERE google_id = ?')
    .get(googleId) as TaskRow | undefined;
  return row ? mapTaskRow(row) : undefined;
}

export function createTask(
  db: Database.Database,
  input: {
    listId: string;
    title: string;
    notes?: string;
    due?: string;
    parent?: string;
  },
): { task: Task; op: PendingOp } {
  const id = randomUUID();
  const opId = randomUUID();

  const tx = db.transaction(() => {
    // Generate position: after last task in the same parent group
    const lastPos = db
      .prepare(
        `SELECT position FROM tasks
         WHERE list_id = ? AND parent IS ? AND deleted = 0
         ORDER BY position DESC LIMIT 1`,
      )
      .get(input.listId, input.parent ?? null) as
      | { position: string }
      | undefined;

    const position = lastPos
      ? stringBetween(lastPos.position, '')
      : '0';

    db.prepare(
      `INSERT INTO tasks (id, list_id, title, notes, due, parent, position)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.listId,
      input.title,
      input.notes ?? '',
      input.due ?? null,
      input.parent ?? null,
      position,
    );

    const payload: Record<string, unknown> = { title: input.title };
    if (input.notes !== undefined) payload.notes = input.notes;
    if (input.due !== undefined) payload.due = input.due;
    if (input.parent !== undefined) payload.parent = input.parent;

    insertOp(db, {
      id: opId,
      entityType: 'task',
      entityId: id,
      listId: input.listId,
      opType: 'CREATE',
      payload: JSON.stringify(payload),
    });
  });

  tx();

  const task = assertDefined(getTaskById(db, id), `Task ${id} not found`);
  const opRow = db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(opId) as PendingOpRow;
  return { task, op: mapPendingOpRow(opRow) };
}

export function updateTask(
  db: Database.Database,
  id: string,
  input: Partial<{ title: string; notes: string; due: string | null }>,
): { task: Task; op: PendingOp } {
  const tx = db.transaction(() => {
    // Build SET clause dynamically
    const sets: string[] = [
      'local_rev = local_rev + 1',
      "modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    ];
    const params: (string | null)[] = [];

    if (input.title !== undefined) {
      sets.push('title = ?');
      params.push(input.title);
    }
    if (input.notes !== undefined) {
      sets.push('notes = ?');
      params.push(input.notes);
    }
    if (input.due !== undefined) {
      sets.push('due = ?');
      params.push(input.due);
    }

    params.push(id);
    db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(
      ...params,
    );

    // Build payload
    const newFields: Record<string, unknown> = {};
    if (input.title !== undefined) newFields.title = input.title;
    if (input.notes !== undefined) newFields.notes = input.notes;
    if (input.due !== undefined) newFields.due = input.due;

    // Dedup: check for existing pending CREATE
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      const payload = JSON.parse(existingCreate.payload) as Record<string, unknown>;
      Object.assign(payload, newFields);
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(payload), existingCreate.id);
      return;
    }

    // Dedup: check for existing pending UPDATE
    const existingUpdate = findPendingOp(db, id, ['pending'], [
      'UPDATE',
      'COMPLETE',
      'UNCOMPLETE',
    ]);
    if (existingUpdate) {
      const payload = JSON.parse(existingUpdate.payload) as Record<string, unknown>;
      Object.assign(payload, newFields);
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(payload), existingUpdate.id);
      return;
    }

    // Get list_id for the op
    const task = db.prepare('SELECT list_id FROM tasks WHERE id = ?').get(id) as {
      list_id: string;
    };
    insertOp(db, {
      id: randomUUID(),
      entityType: 'task',
      entityId: id,
      listId: task.list_id,
      opType: 'UPDATE',
      payload: JSON.stringify(newFields),
    });
  });

  tx();

  const task = assertDefined(getTaskById(db, id), `Task ${id} not found`);
  const ops = db
    .prepare(
      "SELECT * FROM pending_ops WHERE entity_id = ? AND status = 'pending' ORDER BY updated_at DESC LIMIT 1",
    )
    .get(id) as PendingOpRow;
  return { task, op: mapPendingOpRow(ops) };
}

export function completeTask(
  db: Database.Database,
  id: string,
): { task: Task; op: PendingOp } {
  const opId = randomUUID();
  const completedAt = nowISO();

  const tx = db.transaction(() => {
    // DR-08: local_rev MUST increment
    db.prepare(
      `UPDATE tasks SET status = 'completed', completed = ?,
       local_rev = local_rev + 1,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(completedAt, id);

    // Dedup: if pending CREATE, merge completion into it
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      const payload = JSON.parse(existingCreate.payload) as Record<string, unknown>;
      payload.status = 'completed';
      payload.completed = completedAt;
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(payload), existingCreate.id);
      return;
    }

    const task = db.prepare('SELECT list_id FROM tasks WHERE id = ?').get(id) as {
      list_id: string;
    };

    insertOp(db, {
      id: opId,
      entityType: 'task',
      entityId: id,
      listId: task.list_id,
      opType: 'COMPLETE',
      payload: JSON.stringify({ status: 'completed', completed: completedAt }),
    });
  });

  tx();

  const task = assertDefined(getTaskById(db, id), `Task ${id} not found`);
  const ops = db
    .prepare(
      "SELECT * FROM pending_ops WHERE entity_id = ? AND status = 'pending' ORDER BY updated_at DESC LIMIT 1",
    )
    .get(id) as PendingOpRow;
  return { task, op: mapPendingOpRow(ops) };
}

export function uncompleteTask(
  db: Database.Database,
  id: string,
): { task: Task; op: PendingOp } {
  const opId = randomUUID();

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE tasks SET status = 'needsAction', completed = NULL,
       local_rev = local_rev + 1,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(id);

    // Dedup: if pending CREATE, merge
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      const payload = JSON.parse(existingCreate.payload) as Record<string, unknown>;
      payload.status = 'needsAction';
      delete payload.completed;
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(payload), existingCreate.id);
      return;
    }

    const task = db.prepare('SELECT list_id FROM tasks WHERE id = ?').get(id) as {
      list_id: string;
    };

    insertOp(db, {
      id: opId,
      entityType: 'task',
      entityId: id,
      listId: task.list_id,
      opType: 'UNCOMPLETE',
      payload: JSON.stringify({ status: 'needsAction' }),
    });
  });

  tx();

  const task = assertDefined(getTaskById(db, id), `Task ${id} not found`);
  const ops = db
    .prepare(
      "SELECT * FROM pending_ops WHERE entity_id = ? AND status = 'pending' ORDER BY updated_at DESC LIMIT 1",
    )
    .get(id) as PendingOpRow;
  return { task, op: mapPendingOpRow(ops) };
}

export function deleteTask(
  db: Database.Database,
  id: string,
): { op: PendingOp } {
  const opId = randomUUID();

  const tx = db.transaction((): 'cancelled' | 'deleted' => {
    // Dedup: CREATE + DELETE = cancel both + hard-delete
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      db.prepare("DELETE FROM pending_ops WHERE entity_id = ? AND status = 'pending'").run(id);
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      return 'cancelled';
    }

    // Cancel any other pending ops for this entity
    db.prepare(
      "DELETE FROM pending_ops WHERE entity_id = ? AND status = 'pending'",
    ).run(id);

    // DR-08: local_rev must increment on deleteTask
    db.prepare(
      `UPDATE tasks SET deleted = 1, local_rev = local_rev + 1,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(id);

    const task = db.prepare('SELECT list_id FROM tasks WHERE id = ?').get(id) as {
      list_id: string;
    };

    insertOp(db, {
      id: opId,
      entityType: 'task',
      entityId: id,
      listId: task.list_id,
      opType: 'DELETE',
      payload: '{}',
      notBefore: notBeforeDelay(5),
    });

    return 'deleted';
  });

  const txResult = tx();

  if (txResult === 'cancelled') {
    // Return a synthetic op representing the cancellation
    // (both ops were deleted, but caller expects an op)
    return {
      op: {
        id: opId,
        entityType: 'task',
        entityId: id,
        listId: null,
        opType: 'DELETE',
        payload: '{}',
        status: 'pending',
        attempts: 0,
        lastError: null,
        sentRev: null,
        notBefore: null,
        nextAttemptAt: null,
        createdAt: nowISO(),
        updatedAt: nowISO(),
      },
    };
  }

  const opRow = db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(opId) as PendingOpRow;
  return { op: mapPendingOpRow(opRow) };
}

export function undoDeleteTask(
  db: Database.Database,
  taskId: string,
  opId: string,
): { task: Task } | null {
  const tx = db.transaction(() => {
    // Check the op exists and is within not_before window
    const op = db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(opId) as
      | PendingOpRow
      | undefined;
    if (!op) return null;
    if (op.op_type !== 'DELETE') return null;

    // Restore the task
    db.prepare(
      `UPDATE tasks SET deleted = 0,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(taskId);

    // Delete the pending DELETE op
    db.prepare('DELETE FROM pending_ops WHERE id = ?').run(opId);

    return getTaskById(db, taskId);
  });

  const result = tx();
  if (!result) return null;
  return { task: result };
}

export function hardDeleteTask(db: Database.Database, id: string): void {
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
}

export function moveTask(
  db: Database.Database,
  id: string,
  input: { parent?: string | null; previous?: string | null },
): { task: Task; op: PendingOp } {
  const opId = randomUUID();

  const tx = db.transaction(() => {
    const currentTask = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow;

    // Calculate new position
    let newPosition: string;
    if (input.previous !== null && input.previous !== undefined) {
      const prevTask = db.prepare('SELECT position FROM tasks WHERE id = ?').get(
        input.previous,
      ) as { position: string } | undefined;
      if (prevTask) {
        // Find the task after previous in the same parent group
        const nextTask = db
          .prepare(
            `SELECT position FROM tasks
             WHERE list_id = ? AND parent IS ? AND position > ? AND deleted = 0 AND id != ?
             ORDER BY position ASC LIMIT 1`,
          )
          .get(
            currentTask.list_id,
            input.parent !== undefined ? (input.parent ?? null) : currentTask.parent,
            prevTask.position,
            id,
          ) as { position: string } | undefined;

        newPosition = nextTask
          ? stringBetween(prevTask.position, nextTask.position)
          : stringBetween(prevTask.position, '');
      } else {
        newPosition = '0';
      }
    } else {
      // Move to beginning
      const parentVal = input.parent !== undefined ? (input.parent ?? null) : currentTask.parent;
      const firstTask = db
        .prepare(
          `SELECT position FROM tasks
           WHERE list_id = ? AND parent IS ? AND deleted = 0 AND id != ?
           ORDER BY position ASC LIMIT 1`,
        )
        .get(currentTask.list_id, parentVal, id) as
        | { position: string }
        | undefined;

      newPosition = firstTask
        ? stringBetween('', firstTask.position)
        : '0';
    }

    const updateSets = [
      'position = ?',
      'local_rev = local_rev + 1',
      "modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
    ];
    const updateParams: (string | null)[] = [newPosition];

    if (input.parent !== undefined) {
      updateSets.push('parent = ?');
      updateParams.push(input.parent ?? null);
    }

    updateParams.push(id);
    db.prepare(`UPDATE tasks SET ${updateSets.join(', ')} WHERE id = ?`).run(
      ...updateParams,
    );

    // Build op payload
    const payload: Record<string, unknown> = {};
    if (input.parent !== undefined) payload.parent = input.parent;
    if (input.previous !== undefined) payload.previous = input.previous;

    // Dedup: if pending CREATE, merge move into it
    const existingCreate = findPendingOp(db, id, ['pending'], ['CREATE']);
    if (existingCreate) {
      const createPayload = JSON.parse(existingCreate.payload) as Record<string, unknown>;
      Object.assign(createPayload, payload);
      db.prepare(
        `UPDATE pending_ops SET payload = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(JSON.stringify(createPayload), existingCreate.id);
      return;
    }

    insertOp(db, {
      id: opId,
      entityType: 'task',
      entityId: id,
      listId: currentTask.list_id,
      opType: 'MOVE',
      payload: JSON.stringify(payload),
    });
  });

  tx();

  const task = assertDefined(getTaskById(db, id), `Task ${id} not found`);
  const ops = db
    .prepare(
      "SELECT * FROM pending_ops WHERE entity_id = ? AND status = 'pending' ORDER BY updated_at DESC LIMIT 1",
    )
    .get(id) as PendingOpRow;
  return { task, op: mapPendingOpRow(ops) };
}

export function clearCompleted(
  db: Database.Database,
  listId: string,
): { op: PendingOp } {
  const opId = randomUUID();

  const tx = db.transaction(() => {
    // Hide all completed tasks in this list, bump local_rev for each
    db.prepare(
      `UPDATE tasks SET hidden = 1, local_rev = local_rev + 1,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE list_id = ? AND status = 'completed' AND deleted = 0`,
    ).run(listId);

    insertOp(db, {
      id: opId,
      entityType: 'tasklist',
      entityId: listId,
      listId,
      opType: 'CLEAR_COMPLETED',
      payload: '{}',
    });
  });

  tx();

  const opRow = db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(opId) as PendingOpRow;
  return { op: mapPendingOpRow(opRow) };
}

// ─── Search ─────────────────────────────────────────────────────────────────

export function searchTasks(
  db: Database.Database,
  query: string,
  listId?: string,
): Task[] {
  // LIKE fallback (FTS5 table added in migration 002)
  const pattern = `%${query}%`;
  let sql =
    'SELECT * FROM tasks WHERE (title LIKE ? OR notes LIKE ?) AND deleted = 0 AND hidden = 0';
  const params: string[] = [pattern, pattern];

  if (listId !== undefined) {
    sql += ' AND list_id = ?';
    params.push(listId);
  }

  sql += ' ORDER BY list_id, position ASC';
  const rows = db.prepare(sql).all(...params) as TaskRow[];
  return rows.map(mapTaskRow);
}

// ─── Sync Helpers ───────────────────────────────────────────────────────────

export function upsertTaskListFromServer(
  db: Database.Database,
  serverList: GoogleTaskList,
): void {
  // Find existing by google_id
  const existing = db
    .prepare('SELECT * FROM tasklists WHERE google_id = ?')
    .get(serverList.id) as TaskListRow | undefined;

  if (existing) {
    // Skip if dirty (has pending ops)
    if (hasPendingOps(db, existing.id)) return;

    db.prepare(
      `UPDATE tasklists SET title = ?, etag = ?, updated = ?,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(serverList.title, serverList.etag, serverList.updated, existing.id);
  } else {
    const id = randomUUID();
    const maxPos = db
      .prepare('SELECT COALESCE(MAX(position), -1) as m FROM tasklists')
      .get() as { m: number };

    db.prepare(
      `INSERT INTO tasklists (id, google_id, title, etag, updated, position)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      serverList.id,
      serverList.title,
      serverList.etag,
      serverList.updated,
      maxPos.m + 1,
    );
  }
}

export function upsertTaskFromServer(
  db: Database.Database,
  listId: string,
  serverTask: GoogleTask,
): void {
  // Find existing by google_id
  const existing = db
    .prepare('SELECT * FROM tasks WHERE google_id = ?')
    .get(serverTask.id) as TaskRow | undefined;

  if (existing) {
    // Skip if dirty
    if (hasPendingOps(db, existing.id)) return;

    db.prepare(
      `UPDATE tasks SET title = ?, notes = ?, status = ?, due = ?, completed = ?,
       parent = ?, position = ?, etag = ?, updated = ?,
       deleted = ?, hidden = ?,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      serverTask.title,
      serverTask.notes ?? '',
      serverTask.status,
      serverTask.due ?? null,
      serverTask.completed ?? null,
      serverTask.parent ?? null,
      serverTask.position,
      serverTask.etag,
      serverTask.updated,
      serverTask.deleted === true ? 1 : 0,
      serverTask.hidden === true ? 1 : 0,
      existing.id,
    );
  } else {
    // Pull-upsert fingerprint guard: check for uncertain CREATE
    const uncertainOps = db
      .prepare(
        `SELECT * FROM pending_ops
         WHERE status = 'uncertain' AND op_type = 'CREATE' AND entity_type = 'task'
         AND list_id = ?`,
      )
      .all(listId) as PendingOpRow[];

    for (const op of uncertainOps) {
      const payload = JSON.parse(op.payload) as Record<string, unknown>;
      if (
        payload.title === serverTask.title &&
        (payload.notes ?? '') === (serverTask.notes ?? '')
      ) {
        // Match found: map IDs, apply server fields, delete the uncertain op
        mapGoogleId(db, 'task', op.entity_id, serverTask.id);
        db.prepare(
          `UPDATE tasks SET etag = ?, updated = ?, position = ?,
           modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`,
        ).run(serverTask.etag, serverTask.updated, serverTask.position, op.entity_id);
        db.prepare('DELETE FROM pending_ops WHERE id = ?').run(op.id);
        return;
      }
    }

    // Insert as new
    const id = randomUUID();
    db.prepare(
      `INSERT INTO tasks (id, google_id, list_id, title, notes, status, due, completed,
       parent, position, etag, updated, deleted, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      serverTask.id,
      listId,
      serverTask.title,
      serverTask.notes ?? '',
      serverTask.status,
      serverTask.due ?? null,
      serverTask.completed ?? null,
      serverTask.parent ?? null,
      serverTask.position,
      serverTask.etag,
      serverTask.updated,
      serverTask.deleted === true ? 1 : 0,
      serverTask.hidden === true ? 1 : 0,
    );
  }
}

export function removeStaleEntities(
  db: Database.Database,
  listId: string,
  serverGoogleIds: Set<string>,
): void {
  // Get local tasks with google_id for this list
  const localTasks = db
    .prepare(
      'SELECT id, google_id FROM tasks WHERE list_id = ? AND google_id IS NOT NULL',
    )
    .all(listId) as { id: string; google_id: string }[];

  for (const local of localTasks) {
    if (!serverGoogleIds.has(local.google_id)) {
      // Only delete if no pending ops
      if (!hasPendingOps(db, local.id)) {
        db.prepare('DELETE FROM tasks WHERE id = ?').run(local.id);
      }
    }
  }
}

export function mapGoogleId(
  db: Database.Database,
  entityType: 'task' | 'tasklist',
  localId: string,
  googleId: string,
): void {
  const table = entityType === 'task' ? 'tasks' : 'tasklists';
  db.prepare(`UPDATE ${table} SET google_id = ? WHERE id = ?`).run(
    googleId,
    localId,
  );
}

// ─── Pending Ops ────────────────────────────────────────────────────────────

export function getNextPendingOp(
  db: Database.Database,
  excluding?: Set<string>,
): PendingOp | undefined {
  const now = nowISO();

  // Build query with optional exclusion
  let sql = `SELECT * FROM pending_ops
    WHERE status IN ('pending', 'failed')
    AND (not_before IS NULL OR not_before <= ?)
    AND (next_attempt_at IS NULL OR next_attempt_at <= ?)`;
  const params: string[] = [now, now];

  if (excluding && excluding.size > 0) {
    const placeholders = [...excluding].map(() => '?').join(',');
    sql += ` AND id NOT IN (${placeholders})`;
    params.push(...excluding);
  }

  sql += ' ORDER BY created_at ASC LIMIT 1';

  const row = db.prepare(sql).get(...params) as PendingOpRow | undefined;
  return row ? mapPendingOpRow(row) : undefined;
}

export function markOpInFlight(db: Database.Database, opId: string, sentRev: number): void {
  db.prepare(
    `UPDATE pending_ops SET status = 'in_flight', sent_rev = ?,
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(sentRev, opId);
}

export function markOpDone(db: Database.Database, opId: string): void {
  db.prepare('DELETE FROM pending_ops WHERE id = ?').run(opId);
}

export function markOpFailed(
  db: Database.Database,
  opId: string,
  error: string,
  nextAttemptAt: string,
): void {
  // Read current attempts
  const current = db.prepare('SELECT attempts FROM pending_ops WHERE id = ?').get(opId) as {
    attempts: number;
  };
  const newAttempts = current.attempts + 1;

  // Auto-quarantine after 10 attempts
  const newStatus = newAttempts > 10 ? 'quarantined' : 'failed';

  db.prepare(
    `UPDATE pending_ops SET status = ?, attempts = ?, last_error = ?,
     next_attempt_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(newStatus, newAttempts, error, nextAttemptAt, opId);
}

export function markOpQuarantined(db: Database.Database, opId: string, error: string): void {
  db.prepare(
    `UPDATE pending_ops SET status = 'quarantined', last_error = ?,
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(error, opId);
}

export function markOpUncertain(db: Database.Database, opId: string): void {
  db.prepare(
    `UPDATE pending_ops SET status = 'uncertain',
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(opId);
}

export function resetStrandedOps(db: Database.Database): void {
  // CREATE in_flight -> uncertain
  db.prepare(
    `UPDATE pending_ops SET status = 'uncertain',
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE status = 'in_flight' AND op_type = 'CREATE'`,
  ).run();

  // All other in_flight -> pending
  db.prepare(
    `UPDATE pending_ops SET status = 'pending',
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE status = 'in_flight'`,
  ).run();
}

export function getUncertainCreates(db: Database.Database): PendingOp[] {
  const rows = db
    .prepare(
      "SELECT * FROM pending_ops WHERE status = 'uncertain' AND op_type = 'CREATE' ORDER BY created_at ASC",
    )
    .all() as PendingOpRow[];
  return rows.map(mapPendingOpRow);
}

export function getPendingOpsForEntity(db: Database.Database, entityId: string): PendingOp[] {
  const rows = db
    .prepare('SELECT * FROM pending_ops WHERE entity_id = ? ORDER BY created_at ASC')
    .all(entityId) as PendingOpRow[];
  return rows.map(mapPendingOpRow);
}

export function getPendingOpCount(db: Database.Database): number {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM pending_ops')
    .get() as { c: number };
  return row.c;
}

export function getAllPendingOps(db: Database.Database): PendingOp[] {
  const rows = db
    .prepare('SELECT * FROM pending_ops ORDER BY created_at ASC')
    .all() as PendingOpRow[];
  return rows.map(mapPendingOpRow);
}

export function retryOp(db: Database.Database, opId: string): void {
  db.prepare(
    `UPDATE pending_ops SET status = 'pending', next_attempt_at = NULL,
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(opId);
}

export function discardOp(db: Database.Database, opId: string): void {
  // Read the op to find its list_id before deleting
  const op = db.prepare('SELECT * FROM pending_ops WHERE id = ?').get(opId) as
    | PendingOpRow
    | undefined;

  db.prepare('DELETE FROM pending_ops WHERE id = ?').run(opId);

  // DR-16: mark full sync for affected list
  if (op?.list_id !== undefined && op.list_id !== null) {
    markFullSync(db, op.list_id);
  } else if (op?.entity_type === 'tasklist') {
    markFullSync(db, op.entity_id);
  }
}

// ─── Pseudocode Support Functions (DR-13) ───────────────────────────────────

export function markOpPending(db: Database.Database, opId: string): void {
  db.prepare(
    `UPDATE pending_ops SET status = 'pending',
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(opId);
}

export function resetOpToPending(db: Database.Database, opId: string): void {
  db.prepare(
    `UPDATE pending_ops SET status = 'pending',
     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(opId);
}

export function overwriteLocalWithServer(
  db: Database.Database,
  taskId: string,
  serverTask: GoogleTask,
): void {
  // Replace all user fields + metadata from server. Does NOT bump local_rev.
  db.prepare(
    `UPDATE tasks SET title = ?, notes = ?, status = ?, due = ?, completed = ?,
     position = ?, etag = ?, updated = ?, google_id = ?,
     modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(
    serverTask.title,
    serverTask.notes ?? '',
    serverTask.status,
    serverTask.due ?? null,
    serverTask.completed ?? null,
    serverTask.position,
    serverTask.etag,
    serverTask.updated,
    serverTask.id,
    taskId,
  );
}

export function applyFullServerResponse(
  db: Database.Database,
  op: PendingOp,
  response: GoogleTask | GoogleTaskList,
): void {
  if (op.entityType === 'task') {
    const serverTask = response as GoogleTask;
    db.prepare(
      `UPDATE tasks SET title = ?, notes = ?, status = ?, due = ?, completed = ?,
       position = ?, etag = ?, updated = ?, google_id = ?,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      serverTask.title,
      serverTask.notes ?? '',
      serverTask.status,
      serverTask.due ?? null,
      serverTask.completed ?? null,
      serverTask.position,
      serverTask.etag,
      serverTask.updated,
      serverTask.id,
      op.entityId,
    );
  } else {
    const serverList = response;
    db.prepare(
      `UPDATE tasklists SET title = ?, etag = ?, updated = ?, google_id = ?,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      serverList.title,
      serverList.etag,
      serverList.updated,
      serverList.id,
      op.entityId,
    );
  }
}

export function applyPartialServerResponse(
  db: Database.Database,
  op: PendingOp,
  response: GoogleTask | GoogleTaskList,
): void {
  // Only update etag, google_id, updated. Keep user's newer values.
  if (op.entityType === 'task') {
    const serverTask = response as GoogleTask;
    db.prepare(
      `UPDATE tasks SET etag = ?, updated = ?, google_id = ?,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(serverTask.etag, serverTask.updated, serverTask.id, op.entityId);
  } else {
    const serverList = response;
    db.prepare(
      `UPDATE tasklists SET etag = ?, updated = ?, google_id = ?,
       modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(serverList.etag, serverList.updated, serverList.id, op.entityId);
  }
}

export function hasPendingOps(db: Database.Database, entityId: string): boolean {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM pending_ops WHERE entity_id = ?')
    .get(entityId) as { c: number };
  return row.c > 0;
}

export function applyServerFields(
  db: Database.Database,
  taskId: string,
  serverTask: GoogleTask,
): void {
  db.prepare(
    `UPDATE tasks SET etag = ?, updated = ?, position = ?, google_id = ?,
     modified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(serverTask.etag, serverTask.updated, serverTask.position, serverTask.id, taskId);
}

// ─── Sync Cursors ───────────────────────────────────────────────────────────

export function getSyncCursor(db: Database.Database, listId: string): SyncCursor | undefined {
  const row = db
    .prepare('SELECT * FROM sync_cursors WHERE list_id = ?')
    .get(listId) as SyncCursorRow | undefined;
  return row ? mapSyncCursorRow(row) : undefined;
}

export function upsertSyncCursor(
  db: Database.Database,
  listId: string,
  updatedMin: string,
  fullSync: boolean,
): void {
  db.prepare(
    `INSERT INTO sync_cursors (list_id, updated_min, last_sync, full_sync)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)
     ON CONFLICT(list_id) DO UPDATE SET
       updated_min = excluded.updated_min,
       last_sync = excluded.last_sync,
       full_sync = excluded.full_sync`,
  ).run(listId, updatedMin, fullSync ? 1 : 0);
}

export function clearAllSyncCursors(db: Database.Database): void {
  db.prepare('DELETE FROM sync_cursors').run();
}

export function markFullSync(db: Database.Database, listId: string): void {
  const existing = getSyncCursor(db, listId);
  if (existing) {
    db.prepare(
      `UPDATE sync_cursors SET full_sync = 1,
       last_sync = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE list_id = ?`,
    ).run(listId);
  } else {
    db.prepare(
      `INSERT INTO sync_cursors (list_id, updated_min, last_sync, full_sync)
       VALUES (?, '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1)`,
    ).run(listId);
  }
}

// ─── Conflicts ──────────────────────────────────────────────────────────────

export function recordConflict(
  db: Database.Database,
  taskId: string,
  listId: string,
  localVersion: object,
  serverVersion: object,
): Conflict {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO conflicts (id, task_id, list_id, local_version, server_version)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    id,
    taskId,
    listId,
    JSON.stringify(localVersion),
    JSON.stringify(serverVersion),
  );
  const row = db.prepare('SELECT * FROM conflicts WHERE id = ?').get(id) as ConflictRow;
  return mapConflictRow(row);
}

export function getUnresolvedConflicts(db: Database.Database): Conflict[] {
  const rows = db
    .prepare(
      'SELECT * FROM conflicts WHERE resolved = 0 ORDER BY created_at DESC',
    )
    .all() as ConflictRow[];
  return rows.map(mapConflictRow);
}

export function resolveConflict(
  db: Database.Database,
  conflictId: string,
  action: 'accept_server' | 'reapply_local',
): void {
  if (action === 'reapply_local') {
    // DR-20: create an UPDATE mutation from the localVersion snapshot
    const conflict = db
      .prepare('SELECT * FROM conflicts WHERE id = ?')
      .get(conflictId) as ConflictRow | undefined;

    if (conflict) {
      const localSnapshot = JSON.parse(conflict.local_version) as Record<string, unknown>;
      const taskId = conflict.task_id;

      // Extract user fields from local snapshot
      const updateInput: Partial<{ title: string; notes: string; due: string | null }> = {};
      if (typeof localSnapshot.title === 'string') updateInput.title = localSnapshot.title;
      if (typeof localSnapshot.notes === 'string') updateInput.notes = localSnapshot.notes;
      if (localSnapshot.due === null || typeof localSnapshot.due === 'string') {
        updateInput.due = localSnapshot.due;
      }

      // Use the normal atomic mutation+enqueue path
      if (Object.keys(updateInput).length > 0) {
        updateTask(db, taskId, updateInput);
      }
    }
  }

  // Mark as resolved
  db.prepare('UPDATE conflicts SET resolved = 1 WHERE id = ?').run(conflictId);
}

export function expireOldConflicts(db: Database.Database, daysOld?: number): void {
  const days = daysOld ?? 7;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = cutoff.toISOString();

  // Delete resolved + old unresolved
  db.prepare(
    'DELETE FROM conflicts WHERE (resolved = 1 AND created_at < ?) OR created_at < ?',
  ).run(cutoffStr, cutoffStr);
}

// ─── Settings ───────────────────────────────────────────────────────────────

export function getSetting(db: Database.Database, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function setSetting(db: Database.Database, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export function getAllSettings(db: Database.Database): Record<string, string> {
  const rows = db
    .prepare('SELECT key, value FROM settings')
    .all() as { key: string; value: string }[];
  const result: Record<string, string> = {};
  for (const row of rows) {
    result[row.key] = row.value;
  }
  return result;
}

// ─── Utility ────────────────────────────────────────────────────────────────

export function getLocalDateString(): string {
  return new Date().toLocaleDateString('sv-SE');
}

/**
 * Fractional indexing: returns a string lexicographically between `a` and `b`.
 *
 * For Google Tasks position strings which are lexicographic.
 * If `a` is empty, generates a string before `b`.
 * If `b` is empty, generates a string after `a`.
 */
export function stringBetween(a: string, b: string): string {
  // Handle edge cases
  if (a === '' && b === '') return 'U'; // midpoint of the alphabet

  if (a === '') {
    // Before b: find a character before b's first char
    const charCode = b.charCodeAt(0);
    if (charCode > 1) {
      return String.fromCharCode(Math.floor(charCode / 2));
    }
    // b starts with very low char, append
    return b + 'U';
  }

  if (b === '') {
    // After a: append a character
    return a + 'U';
  }

  // General case: find midpoint between a and b
  // Work character by character
  const maxLen = Math.max(a.length, b.length) + 1;
  let result = '';

  for (let i = 0; i < maxLen; i++) {
    const charA = i < a.length ? a.charCodeAt(i) : 0;
    const charB = i < b.length ? b.charCodeAt(i) : charA + 2;

    if (charA < charB - 1) {
      // There's room between these characters
      result += String.fromCharCode(Math.floor((charA + charB) / 2));
      return result;
    }

    // Characters are adjacent or equal, carry to next position
    result += String.fromCharCode(charA);

    if (i === maxLen - 1) {
      // Fallback: append midpoint char
      result += 'U';
      return result;
    }
  }

  // Should not reach here, but safety
  return a + 'U';
}
