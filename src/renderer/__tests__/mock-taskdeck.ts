/**
 * Typed mock of window.taskdeck (TaskDeckAPI).
 * Used by all renderer tests. Provides vi.fn() stubs for every method
 * and typed push-event trigger helpers.
 */
import { vi } from 'vitest';
import type { TaskDeckAPI, SyncStatus, AuthState, Conflict, Task, TaskList, PendingOp, SyncCursor, Settings, DbRebuildResult } from '../../shared/ipc-types';

// ── Default fixture data ─────────────────────────────────────────────────

export const DEFAULT_SYNC_STATUS: SyncStatus = {
  state: 'idle',
  isOffline: false,
  lastSync: '2026-07-17T12:00:00Z',
  lastError: null,
  pendingCount: 0,
};

export const DEFAULT_SETTINGS: Settings = {
  pollIntervalFocused: 30,
  pollIntervalUnfocused: 300,
  showCompleted: true,
  autoStart: false,
  globalHotkey: 'CommandOrControl+Shift+T',
};

export function makeTaskList(overrides: Partial<TaskList> = {}): TaskList {
  return {
    id: crypto.randomUUID(),
    googleId: null,
    title: 'My Tasks',
    etag: null,
    updated: null,
    position: 0,
    deleted: false,
    ...overrides,
  };
}

export function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: crypto.randomUUID(),
    googleId: null,
    listId: crypto.randomUUID(),
    title: 'Test Task',
    notes: '',
    status: 'needsAction',
    due: null,
    completed: null,
    parent: null,
    position: '0',
    etag: null,
    updated: null,
    deleted: false,
    hidden: false,
    ...overrides,
  };
}

export function makeConflict(overrides: Partial<Conflict> = {}): Conflict {
  return {
    id: crypto.randomUUID(),
    taskId: crypto.randomUUID(),
    listId: crypto.randomUUID(),
    localVersion: JSON.stringify({ title: 'local' }),
    serverVersion: JSON.stringify({ title: 'server' }),
    resolved: false,
    createdAt: '2026-07-17T12:00:00Z',
    ...overrides,
  };
}

export function makePendingOp(overrides: Partial<PendingOp> = {}): PendingOp {
  return {
    id: crypto.randomUUID(),
    entityType: 'task',
    entityId: crypto.randomUUID(),
    listId: crypto.randomUUID(),
    opType: 'CREATE',
    payload: '{}',
    status: 'pending',
    attempts: 0,
    lastError: null,
    sentRev: null,
    notBefore: null,
    nextAttemptAt: null,
    createdAt: '2026-07-17T12:00:00Z',
    updatedAt: '2026-07-17T12:00:00Z',
    ...overrides,
  };
}

// ── Push event listener storage ──────────────────────────────────────────

type PushListeners = {
  syncChanged: ((data: { listIds: string[] }) => void)[];
  syncStatusChanged: ((data: SyncStatus) => void)[];
  syncConflict: ((data: Conflict) => void)[];
  authStateChanged: ((data: AuthState) => void)[];
};

let pushListeners: PushListeners;

function resetPushListeners(): void {
  pushListeners = {
    syncChanged: [],
    syncStatusChanged: [],
    syncConflict: [],
    authStateChanged: [],
  };
}

// ── Trigger helpers (call from tests to simulate main->renderer events) ──

export function triggerSyncChanged(data: { listIds: string[] }): void {
  for (const cb of pushListeners.syncChanged) cb(data);
}

export function triggerSyncStatusChanged(data: SyncStatus): void {
  for (const cb of pushListeners.syncStatusChanged) cb(data);
}

export function triggerSyncConflict(data: Conflict): void {
  for (const cb of pushListeners.syncConflict) cb(data);
}

export function triggerAuthStateChanged(data: AuthState): void {
  for (const cb of pushListeners.authStateChanged) cb(data);
}

// ── Mock factory ─────────────────────────────────────────────────────────

export function createMockTaskDeck(): TaskDeckAPI {
  resetPushListeners();

  return {
    // Auth
    authStatus: vi.fn<() => Promise<{ authenticated: boolean }>>()
      .mockResolvedValue({ authenticated: true }),
    authStart: vi.fn<(creds: { clientId: string; clientSecret: string }) => Promise<{ success: boolean; error?: string }>>()
      .mockResolvedValue({ success: true }),
    authLogout: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),

    // Task Lists
    listTaskLists: vi.fn<() => Promise<TaskList[]>>().mockResolvedValue([]),
    createTaskList: vi.fn<(input: { title: string }) => Promise<TaskList>>()
      .mockImplementation(async (input) => makeTaskList({ title: input.title })),
    updateTaskList: vi.fn<(input: { id: string; title: string }) => Promise<TaskList>>()
      .mockImplementation(async (input) => makeTaskList({ id: input.id, title: input.title })),
    deleteTaskList: vi.fn<(input: { id: string }) => Promise<void>>()
      .mockResolvedValue(undefined),

    // Tasks
    listTasks: vi.fn<(input: { listId: string }) => Promise<Task[]>>().mockResolvedValue([]),
    tasksToday: vi.fn<() => Promise<Task[]>>().mockResolvedValue([]),
    tasksUpcoming: vi.fn<() => Promise<Task[]>>().mockResolvedValue([]),
    createTask: vi.fn<(input: { listId: string; title: string; notes?: string; due?: string; parent?: string }) => Promise<Task>>()
      .mockImplementation(async (input) => makeTask({ listId: input.listId, title: input.title })),
    updateTask: vi.fn<(input: { id: string; title?: string; notes?: string; due?: string | null }) => Promise<Task>>()
      .mockImplementation(async (input) => makeTask({ id: input.id, title: input.title ?? 'Updated' })),
    moveTask: vi.fn<(input: { id: string; parent?: string | null; previous?: string | null }) => Promise<Task>>()
      .mockImplementation(async (input) => makeTask({ id: input.id })),
    deleteTask: vi.fn<(input: { id: string }) => Promise<{ opId: string }>>()
      .mockImplementation(async () => ({ opId: crypto.randomUUID() })),
    undoDelete: vi.fn<(input: { taskId: string; opId: string }) => Promise<Task | null>>()
      .mockImplementation(async (input) => makeTask({ id: input.taskId })),
    completeTask: vi.fn<(input: { id: string }) => Promise<Task>>()
      .mockImplementation(async (input) => makeTask({ id: input.id, status: 'completed' })),
    uncompleteTask: vi.fn<(input: { id: string }) => Promise<Task>>()
      .mockImplementation(async (input) => makeTask({ id: input.id, status: 'needsAction' })),
    clearCompleted: vi.fn<(input: { id: string }) => Promise<void>>()
      .mockResolvedValue(undefined),
    searchTasks: vi.fn<(input: { query: string; listId?: string }) => Promise<Task[]>>()
      .mockResolvedValue([]),

    // Sync
    syncStatus: vi.fn<() => Promise<SyncStatus>>()
      .mockResolvedValue({ ...DEFAULT_SYNC_STATUS }),
    syncForce: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),

    // Quick Add
    quickAddSubmit: vi.fn<(input: { listId: string; title: string }) => Promise<Task>>()
      .mockImplementation(async (input) => makeTask({ listId: input.listId, title: input.title })),

    // Settings
    settingsGet: vi.fn<() => Promise<Settings>>()
      .mockResolvedValue({ ...DEFAULT_SETTINGS }),
    settingsUpdate: vi.fn<(input: Partial<Settings>) => Promise<Settings>>()
      .mockResolvedValue({ ...DEFAULT_SETTINGS }),

    // Diagnostics
    diagPendingOps: vi.fn<() => Promise<PendingOp[]>>().mockResolvedValue([]),
    diagSyncCursors: vi.fn<() => Promise<SyncCursor[]>>().mockResolvedValue([]),
    diagConflicts: vi.fn<() => Promise<Conflict[]>>().mockResolvedValue([]),
    diagResolveConflict: vi.fn<(input: { id: string; action: 'accept_server' | 'reapply_local' }) => Promise<void>>()
      .mockResolvedValue(undefined),
    diagRetryOp: vi.fn<(input: { id: string }) => Promise<void>>()
      .mockResolvedValue(undefined),
    diagDiscardOp: vi.fn<(input: { id: string }) => Promise<void>>()
      .mockResolvedValue(undefined),

    // DB
    dbRebuild: vi.fn<() => Promise<DbRebuildResult>>()
      .mockResolvedValue({ success: true }),

    // Window Controls
    windowMinimize: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    windowMaximize: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    windowClose: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),

    // Version
    version: '0.1.0',

    // Push event listeners
    onSyncChanged: vi.fn<(callback: (data: { listIds: string[] }) => void) => () => void>()
      .mockImplementation((callback) => {
        pushListeners.syncChanged.push(callback);
        return () => {
          const idx = pushListeners.syncChanged.indexOf(callback);
          if (idx >= 0) pushListeners.syncChanged.splice(idx, 1);
        };
      }),
    onSyncStatusChanged: vi.fn<(callback: (data: SyncStatus) => void) => () => void>()
      .mockImplementation((callback) => {
        pushListeners.syncStatusChanged.push(callback);
        return () => {
          const idx = pushListeners.syncStatusChanged.indexOf(callback);
          if (idx >= 0) pushListeners.syncStatusChanged.splice(idx, 1);
        };
      }),
    onSyncConflict: vi.fn<(callback: (data: Conflict) => void) => () => void>()
      .mockImplementation((callback) => {
        pushListeners.syncConflict.push(callback);
        return () => {
          const idx = pushListeners.syncConflict.indexOf(callback);
          if (idx >= 0) pushListeners.syncConflict.splice(idx, 1);
        };
      }),
    onAuthStateChanged: vi.fn<(callback: (data: AuthState) => void) => () => void>()
      .mockImplementation((callback) => {
        pushListeners.authStateChanged.push(callback);
        return () => {
          const idx = pushListeners.authStateChanged.indexOf(callback);
          if (idx >= 0) pushListeners.authStateChanged.splice(idx, 1);
        };
      }),
  };
}

// ── Install/teardown helper ──────────────────────────────────────────────

export function installMockTaskDeck(): TaskDeckAPI {
  const mock = createMockTaskDeck();
  Object.defineProperty(window, 'taskdeck', {
    value: mock,
    writable: true,
    configurable: true,
  });
  return mock;
}
