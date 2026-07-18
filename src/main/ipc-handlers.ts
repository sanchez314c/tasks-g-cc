/**
 * src/main/ipc-handlers.ts
 *
 * Registers all ipcMain.handle() channels. Validates every incoming
 * payload with Zod schemas from shared/ipc-types.ts. Enforces per-window
 * capability restrictions via event.sender.id. Returns typed responses.
 */

import type Database from 'better-sqlite3';
import { IPC_CHANNELS } from '../shared/ipc-types.js';
import type { AuthManager } from './auth.js';
import type { EventBus } from './event-bus.js';
import type { SyncEngine } from './sync-engine.js';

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

// ─── Registration ───────────────────────────────────────────────────────────

export function registerIpcHandlers(_deps: {
  db: Database.Database;
  authManager: AuthManager;
  syncEngine: SyncEngine;
  bus: EventBus;
  getWindowCapabilities: () => WindowCapability[];
}): void {
  throw new Error('NotImplemented: ipc-handlers.registerIpcHandlers -- Skill 11');
}
