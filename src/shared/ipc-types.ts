/**
 * src/shared/ipc-types.ts
 *
 * Single source of truth for all IPC channel types.
 * Zod schemas define runtime validation AND derive TypeScript types via z.infer.
 * Used by main-process handlers (validation) and preload (type inference).
 * Zero `any` types.
 */

import { z } from 'zod';

// ─── Base Error Class ────────────────────────────────────────────────────────

export class TaskDeckError extends Error {
  public readonly code: string;
  public readonly recoverable: boolean;

  constructor(message: string, code: string, recoverable: boolean) {
    super(message);
    this.name = 'TaskDeckError';
    this.code = code;
    this.recoverable = recoverable;
  }
}

// ─── Entity Schemas ──────────────────────────────────────────────────────────

export const TaskListSchema = z.object({
  id: z.uuid(),
  googleId: z.string().nullable(),
  title: z.string(),
  etag: z.string().nullable(),
  updated: z.string().nullable(),
  position: z.number(),
  deleted: z.boolean(),
});
export type TaskList = z.infer<typeof TaskListSchema>;

export const TaskSchema = z.object({
  id: z.uuid(),
  googleId: z.string().nullable(),
  listId: z.uuid(),
  title: z.string(),
  notes: z.string(),
  status: z.enum(['needsAction', 'completed']),
  due: z.string().nullable(),
  completed: z.string().nullable(),
  parent: z.string().nullable(),
  position: z.string(),
  etag: z.string().nullable(),
  updated: z.string().nullable(),
  deleted: z.boolean(),
  hidden: z.boolean(),
});
export type Task = z.infer<typeof TaskSchema>;

export const PendingOpSchema = z.object({
  id: z.uuid(),
  entityType: z.enum(['task', 'tasklist']),
  entityId: z.uuid(),
  listId: z.string().nullable(),
  opType: z.enum([
    'CREATE', 'UPDATE', 'DELETE', 'MOVE',
    'COMPLETE', 'UNCOMPLETE', 'CLEAR_COMPLETED',
  ]),
  payload: z.string(),
  status: z.enum(['pending', 'in_flight', 'uncertain', 'failed', 'quarantined']),
  attempts: z.number(),
  lastError: z.string().nullable(),
  sentRev: z.number().nullable(),
  notBefore: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PendingOp = z.infer<typeof PendingOpSchema>;

export const SyncCursorSchema = z.object({
  listId: z.uuid(),
  updatedMin: z.string(),
  lastSync: z.string(),
  fullSync: z.boolean(),
});
export type SyncCursor = z.infer<typeof SyncCursorSchema>;

export const ConflictSchema = z.object({
  id: z.uuid(),
  taskId: z.uuid(),
  listId: z.uuid(),
  localVersion: z.string(),
  serverVersion: z.string(),
  resolved: z.boolean(),
  createdAt: z.string(),
});
export type Conflict = z.infer<typeof ConflictSchema>;

export const SyncStatusSchema = z.object({
  state: z.enum(['idle', 'pushing', 'pulling']),
  isOffline: z.boolean(),
  lastSync: z.string().nullable(),
  lastError: z.string().nullable(),
  pendingCount: z.number(),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const AuthStateSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('authenticated') }),
  z.object({ status: z.literal('unauthenticated') }),
  z.object({ status: z.literal('revoked') }),
  z.object({ status: z.literal('network_error'), message: z.string() }),
]);
export type AuthState = z.infer<typeof AuthStateSchema>;

// ─── Request Schemas ─────────────────────────────────────────────────────────

export const AuthStartSchema = z.object({
  clientId: z.string().min(1).endsWith('.apps.googleusercontent.com').optional(),
  clientSecret: z.string().min(1).optional(),
});

export const CreateTaskListSchema = z.object({
  title: z.string().min(1).max(1024),
});

export const UpdateTaskListSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(1024),
});

export const EntityIdSchema = z.object({
  id: z.uuid(),
});

export const TaskIdSchema = z.object({
  id: z.uuid(),
});

export const ListTasksSchema = z.object({
  listId: z.uuid(),
});

export const CreateTaskSchema = z.object({
  listId: z.uuid(),
  title: z.string().min(1).max(1024),
  notes: z.string().max(8192).optional(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  parent: z.uuid().optional(),
});

export const UpdateTaskSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(1024).optional(),
  notes: z.string().max(8192).optional(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const MoveTaskSchema = z.object({
  id: z.uuid(),
  parent: z.uuid().nullable().optional(),
  previous: z.uuid().nullable().optional(),
});

export const UndoDeleteSchema = z.object({
  taskId: z.uuid(),
  opId: z.uuid(),
});

export const QuickAddSchema = z.object({
  listId: z.uuid(),
  title: z.string().min(1).max(1024),
});

export const SettingsUpdateSchema = z.object({
  pollIntervalFocused: z.number().min(10).max(600).optional(),
  pollIntervalUnfocused: z.number().min(60).max(3600).optional(),
  showCompleted: z.boolean().optional(),
  autoStart: z.boolean().optional(),
  globalHotkey: z.string().optional(),
});

export const DiagResolveConflictSchema = z.object({
  id: z.uuid(),
  action: z.enum(['accept_server', 'reapply_local']),
});

export const DiagRetryOpSchema = z.object({
  id: z.uuid(),
});

export const DiagDiscardOpSchema = z.object({
  id: z.uuid(),
});

export const TaskSearchSchema = z.object({
  query: z.string().min(1),
  listId: z.uuid().optional(),
});

export const DbRebuildResultSchema = z.object({
  success: z.boolean(),
  blocked: z.boolean().optional(),
  pendingCount: z.number().optional(),
});
export type DbRebuildResult = z.infer<typeof DbRebuildResultSchema>;

export const SettingsSchema = z.object({
  pollIntervalFocused: z.number(),
  pollIntervalUnfocused: z.number(),
  showCompleted: z.boolean(),
  autoStart: z.boolean(),
  globalHotkey: z.string(),
});
export type Settings = z.infer<typeof SettingsSchema>;

// ─── IPC Channel Names ──────────────────────────────────────────────────────

export const IPC_CHANNELS = {
  // Auth
  AUTH_STATUS: 'auth:status',
  AUTH_START: 'auth:start',
  AUTH_LOGOUT: 'auth:logout',

  // Task Lists
  TASKLISTS_LIST: 'tasklists:list',
  TASKLISTS_CREATE: 'tasklists:create',
  TASKLISTS_UPDATE: 'tasklists:update',
  TASKLISTS_DELETE: 'tasklists:delete',

  // Tasks
  TASKS_LIST: 'tasks:list',
  TASKS_TODAY: 'tasks:today',
  TASKS_UPCOMING: 'tasks:upcoming',
  TASKS_CREATE: 'tasks:create',
  TASKS_UPDATE: 'tasks:update',
  TASKS_MOVE: 'tasks:move',
  TASKS_DELETE: 'tasks:delete',
  TASKS_UNDO_DELETE: 'tasks:undo-delete',
  TASKS_COMPLETE: 'tasks:complete',
  TASKS_UNCOMPLETE: 'tasks:uncomplete',
  TASKS_CLEAR: 'tasks:clear',
  TASKS_SEARCH: 'tasks:search',

  // Sync
  SYNC_STATUS: 'sync:status',
  SYNC_FORCE: 'sync:force',

  // Quick Add
  QUICKADD_SUBMIT: 'quickadd:submit',

  // Settings
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  // Diagnostics
  DIAG_PENDING_OPS: 'diag:pending-ops',
  DIAG_SYNC_CURSORS: 'diag:sync-cursors',
  DIAG_CONFLICTS: 'diag:conflicts',
  DIAG_RESOLVE_CONFLICT: 'diag:resolve-conflict',
  DIAG_RETRY_OP: 'diag:retry-op',
  DIAG_DISCARD_OP: 'diag:discard-op',

  // Database
  DB_REBUILD: 'db:rebuild',

  // Window Controls
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE: 'window:maximize',
  WINDOW_CLOSE: 'window:close',
} as const;

// ─── Push Event Names ────────────────────────────────────────────────────────

export const PUSH_EVENTS = {
  SYNC_CHANGED: 'sync:changed',
  SYNC_STATUS_CHANGED: 'sync:status-changed',
  SYNC_CONFLICT: 'sync:conflict',
  AUTH_STATE_CHANGED: 'auth:state-changed',
} as const;

// ─── SQLite Schema DDL ──────────────────────────────────────────────────────

export const WAL_PRAGMAS = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA cache_size = -8000;
` as const;

export const MIGRATION_001 = `
-- Version tracking
CREATE TABLE schema_version (
    version INTEGER NOT NULL DEFAULT 0
);
INSERT INTO schema_version (version) VALUES (1);

-- Task Lists
CREATE TABLE tasklists (
    id          TEXT PRIMARY KEY,
    google_id   TEXT UNIQUE,
    title       TEXT NOT NULL,
    etag        TEXT,
    updated     TEXT,
    position    INTEGER NOT NULL DEFAULT 0,
    local_rev   INTEGER NOT NULL DEFAULT 0,
    deleted     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    modified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Tasks
CREATE TABLE tasks (
    id          TEXT PRIMARY KEY,
    google_id   TEXT UNIQUE,
    list_id     TEXT NOT NULL REFERENCES tasklists(id) ON DELETE CASCADE,
    title       TEXT NOT NULL DEFAULT '',
    notes       TEXT DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'needsAction'
                    CHECK (status IN ('needsAction', 'completed')),
    due         TEXT,
    completed   TEXT,
    parent      TEXT,
    position    TEXT NOT NULL DEFAULT '0',
    etag        TEXT,
    updated     TEXT,
    local_rev   INTEGER NOT NULL DEFAULT 0,
    deleted     INTEGER NOT NULL DEFAULT 0,
    hidden      INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    modified_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_tasks_list_position ON tasks(list_id, position) WHERE deleted = 0;
CREATE INDEX idx_tasks_status ON tasks(status) WHERE deleted = 0;
CREATE INDEX idx_tasks_due ON tasks(due) WHERE due IS NOT NULL AND deleted = 0;
CREATE INDEX idx_tasks_parent ON tasks(list_id, parent) WHERE deleted = 0;
CREATE INDEX idx_tasks_list_updated ON tasks(list_id, updated);
CREATE INDEX idx_tasks_google_id ON tasks(google_id) WHERE google_id IS NOT NULL;

-- Pending Operations Queue
CREATE TABLE pending_ops (
    id              TEXT PRIMARY KEY,
    entity_type     TEXT NOT NULL CHECK (entity_type IN ('task', 'tasklist')),
    entity_id       TEXT NOT NULL,
    list_id         TEXT,
    op_type         TEXT NOT NULL
                        CHECK (op_type IN ('CREATE','UPDATE','DELETE','MOVE',
                                           'COMPLETE','UNCOMPLETE','CLEAR_COMPLETED')),
    payload         TEXT NOT NULL DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'in_flight', 'uncertain',
                                          'failed', 'quarantined')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    sent_rev        INTEGER,
    not_before      TEXT,
    next_attempt_at TEXT,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_pending_ops_status ON pending_ops(status, created_at);
CREATE INDEX idx_pending_ops_entity ON pending_ops(entity_id);

-- Sync Cursors (per-list)
CREATE TABLE sync_cursors (
    list_id     TEXT PRIMARY KEY REFERENCES tasklists(id) ON DELETE CASCADE,
    updated_min TEXT NOT NULL,
    last_sync   TEXT NOT NULL,
    full_sync   INTEGER NOT NULL DEFAULT 1
);

-- Conflicts (task-only)
CREATE TABLE conflicts (
    id              TEXT PRIMARY KEY,
    task_id         TEXT NOT NULL,
    list_id         TEXT NOT NULL,
    local_version   TEXT NOT NULL,
    server_version  TEXT NOT NULL,
    resolved        INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_conflicts_unresolved ON conflicts(resolved, created_at)
    WHERE resolved = 0;

-- Settings (key-value)
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES
    ('poll_interval_focused', '30'),
    ('poll_interval_unfocused', '300'),
    ('show_completed', 'true'),
    ('auto_start', 'false'),
    ('global_hotkey', '"CommandOrControl+Shift+T"');
` as const;

// ─── Google Tasks API Schemas (for main process) ────────────────────────────

export const GoogleTaskListSchema = z.object({
  id: z.string(),
  title: z.string(),
  etag: z.string(),
  updated: z.string(),
  kind: z.string().optional(),
  selfLink: z.string().optional(),
});
export type GoogleTaskList = z.infer<typeof GoogleTaskListSchema>;

export const GoogleTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string().optional(),
  status: z.enum(['needsAction', 'completed']),
  due: z.string().optional(),
  completed: z.string().optional(),
  parent: z.string().optional(),
  position: z.string(),
  etag: z.string(),
  updated: z.string(),
  hidden: z.boolean().optional(),
  deleted: z.boolean().optional(),
  kind: z.string().optional(),
  selfLink: z.string().optional(),
  links: z.array(z.unknown()).optional(),
});
export type GoogleTask = z.infer<typeof GoogleTaskSchema>;

export const PagedTaskListResponseSchema = z.object({
  items: z.array(GoogleTaskListSchema).optional(),
  nextPageToken: z.string().optional(),
  kind: z.string().optional(),
  etag: z.string().optional(),
});

export const PagedTaskResponseSchema = z.object({
  items: z.array(GoogleTaskSchema).optional(),
  nextPageToken: z.string().optional(),
  kind: z.string().optional(),
  etag: z.string().optional(),
});

export interface PagedResponse<T> {
  items?: T[] | undefined;
  nextPageToken?: string | undefined;
}

// ─── Preload API Shape (for renderer type safety) ───────────────────────────

export interface TaskDeckAPI {
  // Auth
  authStatus(): Promise<{ authenticated: boolean }>;
  authStart(creds: { clientId: string; clientSecret: string }): Promise<{ success: boolean; error?: string }>;
  authLogout(): Promise<void>;

  // Task Lists
  listTaskLists(): Promise<TaskList[]>;
  createTaskList(input: { title: string }): Promise<TaskList>;
  updateTaskList(input: { id: string; title: string }): Promise<TaskList>;
  deleteTaskList(input: { id: string }): Promise<void>;

  // Tasks
  listTasks(input: { listId: string }): Promise<Task[]>;
  tasksToday(): Promise<Task[]>;
  tasksUpcoming(): Promise<Task[]>;
  createTask(input: { listId: string; title: string; notes?: string; due?: string; parent?: string }): Promise<Task>;
  updateTask(input: { id: string; title?: string; notes?: string; due?: string | null }): Promise<Task>;
  moveTask(input: { id: string; parent?: string | null; previous?: string | null }): Promise<Task>;
  deleteTask(input: { id: string }): Promise<{ opId: string }>;
  undoDelete(input: { taskId: string; opId: string }): Promise<Task | null>;
  completeTask(input: { id: string }): Promise<Task>;
  uncompleteTask(input: { id: string }): Promise<Task>;
  clearCompleted(input: { id: string }): Promise<void>;

  // Sync
  syncStatus(): Promise<SyncStatus>;
  syncForce(): Promise<void>;

  // Quick Add
  quickAddSubmit(input: { listId: string; title: string }): Promise<Task>;

  // Settings
  settingsGet(): Promise<Settings>;
  settingsUpdate(input: Partial<Settings>): Promise<Settings>;

  // Diagnostics
  diagPendingOps(): Promise<PendingOp[]>;
  diagSyncCursors(): Promise<SyncCursor[]>;
  diagConflicts(): Promise<Conflict[]>;
  diagResolveConflict(input: { id: string; action: 'accept_server' | 'reapply_local' }): Promise<void>;
  diagRetryOp(input: { id: string }): Promise<void>;
  diagDiscardOp(input: { id: string }): Promise<void>;

  // DB
  dbRebuild(): Promise<DbRebuildResult>;

  // Window Controls
  windowMinimize(): Promise<void>;
  windowMaximize(): Promise<void>;
  windowClose(): Promise<void>;

  // Version
  readonly version: string;

  // Push event listeners (returns unsubscribe function)
  onSyncChanged(callback: (data: { listIds: string[] }) => void): () => void;
  onSyncStatusChanged(callback: (data: SyncStatus) => void): () => void;
  onSyncConflict(callback: (data: Conflict) => void): () => void;
  onAuthStateChanged(callback: (data: AuthState) => void): () => void;
}

// ─── Window global augmentation ─────────────────────────────────────────────

declare global {
  interface Window {
    taskdeck: TaskDeckAPI;
  }
}
