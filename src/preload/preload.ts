/**
 * src/preload/preload.ts
 *
 * Sandboxed bridge between main process and renderer.
 * Exposes typed TaskDeckAPI on window.taskdeck via contextBridge.
 * No raw ipcRenderer exposure. Listener cleanup via removeListener.
 */

import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, PUSH_EVENTS } from '../shared/ipc-types';
import type { TaskDeckAPI } from '../shared/ipc-types';

const api: TaskDeckAPI = {
  // ── Auth ──────────────────────────────────────────────────────────────
  authStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_STATUS),
  authStart: (creds) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_START, creds),
  authLogout: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_LOGOUT),

  // ── Task Lists ────────────────────────────────────────────────────────
  listTaskLists: () => ipcRenderer.invoke(IPC_CHANNELS.TASKLISTS_LIST),
  createTaskList: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKLISTS_CREATE, input),
  updateTaskList: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKLISTS_UPDATE, input),
  deleteTaskList: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKLISTS_DELETE, input),

  // ── Tasks ─────────────────────────────────────────────────────────────
  listTasks: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_LIST, input),
  tasksToday: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS_TODAY),
  tasksUpcoming: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS_UPCOMING),
  createTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_CREATE, input),
  updateTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_UPDATE, input),
  moveTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_MOVE, input),
  deleteTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_DELETE, input),
  undoDelete: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_UNDO_DELETE, input),
  completeTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_COMPLETE, input),
  uncompleteTask: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_UNCOMPLETE, input),
  clearCompleted: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_CLEAR, input),
  searchTasks: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_SEARCH, input),

  // ── Sync ──────────────────────────────────────────────────────────────
  syncStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_STATUS),
  syncForce: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_FORCE),

  // ── Quick Add ─────────────────────────────────────────────────────────
  quickAddSubmit: (input) => ipcRenderer.invoke(IPC_CHANNELS.QUICKADD_SUBMIT, input),

  // ── Settings ──────────────────────────────────────────────────────────
  settingsGet: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  settingsUpdate: (input) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, input),

  // ── Diagnostics ───────────────────────────────────────────────────────
  diagPendingOps: () => ipcRenderer.invoke(IPC_CHANNELS.DIAG_PENDING_OPS),
  diagSyncCursors: () => ipcRenderer.invoke(IPC_CHANNELS.DIAG_SYNC_CURSORS),
  diagConflicts: () => ipcRenderer.invoke(IPC_CHANNELS.DIAG_CONFLICTS),
  diagResolveConflict: (input) => ipcRenderer.invoke(IPC_CHANNELS.DIAG_RESOLVE_CONFLICT, input),
  diagRetryOp: (input) => ipcRenderer.invoke(IPC_CHANNELS.DIAG_RETRY_OP, input),
  diagDiscardOp: (input) => ipcRenderer.invoke(IPC_CHANNELS.DIAG_DISCARD_OP, input),

  // ── DB ────────────────────────────────────────────────────────────────
  dbRebuild: () => ipcRenderer.invoke(IPC_CHANNELS.DB_REBUILD),

  // ── Window Controls ───────────────────────────────────────────────────
  windowMinimize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MINIMIZE),
  windowMaximize: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_MAXIMIZE),
  windowClose: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_CLOSE),

  // ── Version ───────────────────────────────────────────────────────────
  version: '__BUILD_VERSION__',

  // ── Push Event Listeners ──────────────────────────────────────────────
  onSyncChanged(callback) {
    const handler = (_event: IpcRendererEvent, data: { listIds: string[] }): void => { callback(data); };
    ipcRenderer.on(PUSH_EVENTS.SYNC_CHANGED, handler);
    return () => { ipcRenderer.removeListener(PUSH_EVENTS.SYNC_CHANGED, handler); };
  },

  onSyncStatusChanged(callback) {
    const handler = (_event: IpcRendererEvent, data: Parameters<typeof callback>[0]): void => { callback(data); };
    ipcRenderer.on(PUSH_EVENTS.SYNC_STATUS_CHANGED, handler);
    return () => { ipcRenderer.removeListener(PUSH_EVENTS.SYNC_STATUS_CHANGED, handler); };
  },

  onSyncConflict(callback) {
    const handler = (_event: IpcRendererEvent, data: Parameters<typeof callback>[0]): void => { callback(data); };
    ipcRenderer.on(PUSH_EVENTS.SYNC_CONFLICT, handler);
    return () => { ipcRenderer.removeListener(PUSH_EVENTS.SYNC_CONFLICT, handler); };
  },

  onAuthStateChanged(callback) {
    const handler = (_event: IpcRendererEvent, data: Parameters<typeof callback>[0]): void => { callback(data); };
    ipcRenderer.on(PUSH_EVENTS.AUTH_STATE_CHANGED, handler);
    return () => { ipcRenderer.removeListener(PUSH_EVENTS.AUTH_STATE_CHANGED, handler); };
  },
};

contextBridge.exposeInMainWorld('taskdeck', api);
