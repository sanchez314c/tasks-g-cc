/**
 * src/main/ipc-handlers.ts
 *
 * Registers all ipcMain.handle() channels. Validates every incoming
 * payload with Zod schemas from shared/ipc-types.ts. Enforces per-window
 * capability restrictions via event.sender.id. Returns typed responses.
 */

import { ipcMain, BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import type Database from 'better-sqlite3';
import {
  IPC_CHANNELS,
  AuthStartSchema,
  CreateTaskListSchema,
  UpdateTaskListSchema,
  EntityIdSchema,
  TaskIdSchema,
  ListTasksSchema,
  CreateTaskSchema,
  UpdateTaskSchema,
  MoveTaskSchema,
  UndoDeleteSchema,
  QuickAddSchema,
  SettingsUpdateSchema,
  DiagResolveConflictSchema,
  DiagRetryOpSchema,
  DiagDiscardOpSchema,
  TaskSearchSchema,
} from '../shared/ipc-types.js';
import type { Settings, SyncCursor, DbRebuildResult } from '../shared/ipc-types.js';
import type { AuthManager } from './auth.js';
import type { EventBus, EventMap } from './event-bus.js';
import type { SyncEngine } from './sync-engine.js';
import * as repo from './repository.js';
import { rebuildDatabase } from './db.js';

// ─── Capability Types ───────────────────────────────────────────────────────

export interface WindowCapability {
  windowId: number;
  channels: Set<string>;
}

// ─── Channel Sets ───────────────────────────────────────────────────────────

export const MAIN_WINDOW_CHANNELS: ReadonlySet<string> = new Set(
  Object.values(IPC_CHANNELS),
);

export const QUICK_ADD_CHANNELS: ReadonlySet<string> = new Set([
  IPC_CHANNELS.TASKLISTS_LIST,
  IPC_CHANNELS.TASKS_CREATE,
  IPC_CHANNELS.QUICKADD_SUBMIT,
]);

// ─── Settings Helpers ───────────────────────────────────────────────────────

const SETTINGS_DEFAULTS: Settings = {
  pollIntervalFocused: 30,
  pollIntervalUnfocused: 300,
  showCompleted: true,
  autoStart: false,
  globalHotkey: 'CommandOrControl+Shift+T',
};

function parseSetting<T>(raw: Record<string, string>, key: string, fallback: T): T {
  const value = raw[key];
  if (value === undefined) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** Read all settings from DB and return typed Settings object. */
export function readSettingsFromDb(db: Database.Database): Settings {
  const raw = repo.getAllSettings(db);
  return {
    pollIntervalFocused: parseSetting<number>(raw, 'poll_interval_focused', SETTINGS_DEFAULTS.pollIntervalFocused),
    pollIntervalUnfocused: parseSetting<number>(raw, 'poll_interval_unfocused', SETTINGS_DEFAULTS.pollIntervalUnfocused),
    showCompleted: parseSetting<boolean>(raw, 'show_completed', SETTINGS_DEFAULTS.showCompleted),
    autoStart: parseSetting<boolean>(raw, 'auto_start', SETTINGS_DEFAULTS.autoStart),
    globalHotkey: parseSetting<string>(raw, 'global_hotkey', SETTINGS_DEFAULTS.globalHotkey),
  };
}

// ─── Registration ───────────────────────────────────────────────────────────

export function registerIpcHandlers(deps: {
  db: Database.Database;
  authManager: AuthManager;
  syncEngine: SyncEngine;
  bus: EventBus;
  getWindowCapabilities: () => WindowCapability[];
}): void {
  let db = deps.db;
  const { authManager, syncEngine, bus, getWindowCapabilities } = deps;

  // ── Capability Check ──────────────────────────────────────────────

  function checkCapability(event: IpcMainInvokeEvent, channel: string): void {
    const caps = getWindowCapabilities();
    const allowed = caps.find((c) => c.windowId === event.sender.id);
    if (allowed?.channels.has(channel) !== true) {
      throw new Error(`Channel '${channel}' not allowed for this window`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  //  Auth Domain (3 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.AUTH_STATUS, (event) => {
    checkCapability(event, IPC_CHANNELS.AUTH_STATUS);
    return { authenticated: authManager.isAuthenticated() };
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_START, async (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.AUTH_START);
    const payload = AuthStartSchema.parse(rawPayload);
    if (payload.clientId !== undefined && payload.clientSecret !== undefined) {
      authManager.storeCredentials({
        clientId: payload.clientId,
        clientSecret: payload.clientSecret,
      });
    }
    return authManager.startAuthFlow();
  });

  ipcMain.handle(IPC_CHANNELS.AUTH_LOGOUT, (event) => {
    checkCapability(event, IPC_CHANNELS.AUTH_LOGOUT);
    authManager.logout();
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Task Lists Domain (4 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.TASKLISTS_LIST, (event) => {
    checkCapability(event, IPC_CHANNELS.TASKLISTS_LIST);
    return repo.getAllTaskLists(db).filter((tl) => !tl.deleted);
  });

  ipcMain.handle(IPC_CHANNELS.TASKLISTS_CREATE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKLISTS_CREATE);
    const payload = CreateTaskListSchema.parse(rawPayload);
    const result = repo.createTaskList(db, payload);
    void syncEngine.syncNow();
    return result.taskList;
  });

  ipcMain.handle(IPC_CHANNELS.TASKLISTS_UPDATE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKLISTS_UPDATE);
    const payload = UpdateTaskListSchema.parse(rawPayload);
    const result = repo.updateTaskList(db, payload.id, { title: payload.title });
    void syncEngine.syncNow();
    return result.taskList;
  });

  ipcMain.handle(IPC_CHANNELS.TASKLISTS_DELETE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKLISTS_DELETE);
    const payload = EntityIdSchema.parse(rawPayload);
    repo.deleteTaskList(db, payload.id);
    void syncEngine.syncNow();
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Tasks Domain (12 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.TASKS_LIST, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_LIST);
    const payload = ListTasksSchema.parse(rawPayload);
    return repo.getTasksByList(db, payload.listId);
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_TODAY, (event) => {
    checkCapability(event, IPC_CHANNELS.TASKS_TODAY);
    return repo.getTasksDueToday(db);
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_UPCOMING, (event) => {
    checkCapability(event, IPC_CHANNELS.TASKS_UPCOMING);
    return repo.getTasksUpcoming(db);
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_CREATE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_CREATE);
    const payload = CreateTaskSchema.parse(rawPayload);
    // Build input explicitly to satisfy exactOptionalPropertyTypes
    const input: { listId: string; title: string; notes?: string; due?: string; parent?: string } = {
      listId: payload.listId,
      title: payload.title,
    };
    if (payload.notes !== undefined) input.notes = payload.notes;
    if (payload.due !== undefined) input.due = payload.due;
    if (payload.parent !== undefined) input.parent = payload.parent;
    const result = repo.createTask(db, input);
    void syncEngine.syncNow();
    return result.task;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_UPDATE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_UPDATE);
    const payload = UpdateTaskSchema.parse(rawPayload);
    // Build input explicitly to satisfy exactOptionalPropertyTypes
    const fields: Partial<{ title: string; notes: string; due: string | null }> = {};
    if (payload.title !== undefined) fields.title = payload.title;
    if (payload.notes !== undefined) fields.notes = payload.notes;
    if (payload.due !== undefined) fields.due = payload.due;
    const result = repo.updateTask(db, payload.id, fields);
    void syncEngine.syncNow();
    return result.task;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_MOVE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_MOVE);
    const payload = MoveTaskSchema.parse(rawPayload);
    // Build input explicitly to satisfy exactOptionalPropertyTypes
    const opts: { parent?: string | null; previous?: string | null } = {};
    if (payload.parent !== undefined) opts.parent = payload.parent;
    if (payload.previous !== undefined) opts.previous = payload.previous;
    const result = repo.moveTask(db, payload.id, opts);
    void syncEngine.syncNow();
    return result.task;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_DELETE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_DELETE);
    const payload = TaskIdSchema.parse(rawPayload);
    const result = repo.deleteTask(db, payload.id);
    void syncEngine.syncNow();
    return { opId: result.op.id };
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_UNDO_DELETE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_UNDO_DELETE);
    const payload = UndoDeleteSchema.parse(rawPayload);
    const result = repo.undoDeleteTask(db, payload.taskId, payload.opId);
    return result?.task ?? null;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_COMPLETE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_COMPLETE);
    const payload = TaskIdSchema.parse(rawPayload);
    const result = repo.completeTask(db, payload.id);
    void syncEngine.syncNow();
    return result.task;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_UNCOMPLETE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_UNCOMPLETE);
    const payload = TaskIdSchema.parse(rawPayload);
    const result = repo.uncompleteTask(db, payload.id);
    void syncEngine.syncNow();
    return result.task;
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_CLEAR, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_CLEAR);
    const payload = EntityIdSchema.parse(rawPayload);
    repo.clearCompleted(db, payload.id);
    void syncEngine.syncNow();
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_SEARCH, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.TASKS_SEARCH);
    const payload = TaskSearchSchema.parse(rawPayload);
    return repo.searchTasks(db, payload.query, payload.listId);
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Sync Domain (2 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.SYNC_STATUS, (event) => {
    checkCapability(event, IPC_CHANNELS.SYNC_STATUS);
    return syncEngine.getStatus();
  });

  ipcMain.handle(IPC_CHANNELS.SYNC_FORCE, async (event) => {
    checkCapability(event, IPC_CHANNELS.SYNC_FORCE);
    await syncEngine.syncNow();
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Quick Add Domain (1 channel)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.QUICKADD_SUBMIT, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.QUICKADD_SUBMIT);
    const payload = QuickAddSchema.parse(rawPayload);
    const result = repo.createTask(db, {
      listId: payload.listId,
      title: payload.title,
    });
    void syncEngine.syncNow();
    return result.task;
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Settings Domain (2 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, (event) => {
    checkCapability(event, IPC_CHANNELS.SETTINGS_GET);
    return readSettingsFromDb(db);
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.SETTINGS_UPDATE);
    const payload = SettingsUpdateSchema.parse(rawPayload);

    if (payload.pollIntervalFocused !== undefined) {
      repo.setSetting(db, 'poll_interval_focused', JSON.stringify(payload.pollIntervalFocused));
    }
    if (payload.pollIntervalUnfocused !== undefined) {
      repo.setSetting(db, 'poll_interval_unfocused', JSON.stringify(payload.pollIntervalUnfocused));
    }
    if (payload.showCompleted !== undefined) {
      repo.setSetting(db, 'show_completed', JSON.stringify(payload.showCompleted));
    }
    if (payload.autoStart !== undefined) {
      repo.setSetting(db, 'auto_start', JSON.stringify(payload.autoStart));
    }
    if (payload.globalHotkey !== undefined) {
      repo.setSetting(db, 'global_hotkey', JSON.stringify(payload.globalHotkey));
    }

    return readSettingsFromDb(db);
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Diagnostics Domain (6 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.DIAG_PENDING_OPS, (event) => {
    checkCapability(event, IPC_CHANNELS.DIAG_PENDING_OPS);
    return repo.getAllPendingOps(db);
  });

  ipcMain.handle(IPC_CHANNELS.DIAG_SYNC_CURSORS, (event) => {
    checkCapability(event, IPC_CHANNELS.DIAG_SYNC_CURSORS);
    const lists = repo.getAllTaskLists(db);
    const cursors: SyncCursor[] = [];
    for (const list of lists) {
      const cursor = repo.getSyncCursor(db, list.id);
      if (cursor !== undefined) cursors.push(cursor);
    }
    return cursors;
  });

  ipcMain.handle(IPC_CHANNELS.DIAG_CONFLICTS, (event) => {
    checkCapability(event, IPC_CHANNELS.DIAG_CONFLICTS);
    return repo.getUnresolvedConflicts(db);
  });

  ipcMain.handle(IPC_CHANNELS.DIAG_RESOLVE_CONFLICT, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.DIAG_RESOLVE_CONFLICT);
    const payload = DiagResolveConflictSchema.parse(rawPayload);
    repo.resolveConflict(db, payload.id, payload.action);
    void syncEngine.syncNow();
  });

  ipcMain.handle(IPC_CHANNELS.DIAG_RETRY_OP, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.DIAG_RETRY_OP);
    const payload = DiagRetryOpSchema.parse(rawPayload);
    repo.retryOp(db, payload.id);
    void syncEngine.syncNow();
  });

  ipcMain.handle(IPC_CHANNELS.DIAG_DISCARD_OP, (event, rawPayload: unknown) => {
    checkCapability(event, IPC_CHANNELS.DIAG_DISCARD_OP);
    const payload = DiagDiscardOpSchema.parse(rawPayload);
    repo.discardOp(db, payload.id);
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Database Domain (1 channel)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.DB_REBUILD, async (event) => {
    checkCapability(event, IPC_CHANNELS.DB_REBUILD);

    const pendingCount = repo.getPendingOpCount(db);
    if (pendingCount > 0) {
      return { success: false, blocked: true, pendingCount } satisfies DbRebuildResult;
    }

    try {
      await syncEngine.stop();
      const dbPath = db.name;
      db = rebuildDatabase(db, dbPath);
      syncEngine.start();
      return { success: true } satisfies DbRebuildResult;
    } catch {
      return { success: false } satisfies DbRebuildResult;
    }
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Window Controls Domain (3 channels)
  // ═══════════════════════════════════════════════════════════════════

  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    checkCapability(event, IPC_CHANNELS.WINDOW_MINIMIZE);
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_MAXIMIZE, (event) => {
    checkCapability(event, IPC_CHANNELS.WINDOW_MAXIMIZE);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) {
      if (win.isMaximized()) {
        win.restore();
      } else {
        win.maximize();
      }
    }
  });

  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    checkCapability(event, IPC_CHANNELS.WINDOW_CLOSE);
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  // ═══════════════════════════════════════════════════════════════════
  //  Push Event Forwarding (4 events)
  // ═══════════════════════════════════════════════════════════════════

  function forwardToWindows(eventName: keyof EventMap): void {
    bus.on(eventName, (data: unknown) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(eventName, data);
        }
      }
    });
  }

  forwardToWindows('sync:changed');
  forwardToWindows('sync:status-changed');
  forwardToWindows('sync:conflict');
  forwardToWindows('auth:state-changed');
}
