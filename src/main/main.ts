/**
 * src/main/main.ts
 *
 * Application lifecycle entry point. Owns single-instance lock, window
 * creation, system tray, global hotkey registration, CSP installation,
 * navigation denial, EventBus-to-webContents wiring, and graceful
 * shutdown orchestration.
 *
 * Boot order per Architecture Section 8.
 */

import type { BrowserWindow, Tray } from 'electron';
import type { EventBus } from './event-bus.js';

// ─── Internal Functions ─────────────────────────────────────────────────────

function createMainWindow(): BrowserWindow {
  throw new Error('NotImplemented: main.createMainWindow -- Skill 11');
}

function createQuickAddWindow(): BrowserWindow {
  throw new Error('NotImplemented: main.createQuickAddWindow -- Skill 11');
}

function wireEventBusToWindows(_bus: EventBus): void {
  throw new Error('NotImplemented: main.wireEventBusToWindows -- Skill 11');
}

function createTray(_bus: EventBus): Tray {
  throw new Error('NotImplemented: main.createTray -- Skill 11');
}

function registerGlobalHotkey(_accelerator: string): boolean {
  throw new Error('NotImplemented: main.registerGlobalHotkey -- Skill 11');
}

// ─── Boot Sequence ──────────────────────────────────────────────────────────
// See Architecture Section 8 for detailed boot order.
//
//  1. REQUEST SINGLE-INSTANCE LOCK
//  2. INSTALL CSP
//  3. DENY NAVIGATION + WINDOW OPENS
//  4. OPEN DATABASE
//  5. RUN MIGRATIONS
//  6. INTEGRITY CHECK
//  7. RESET STRANDED OPS
//  8. INITIALIZE EVENT BUS
//  9. INITIALIZE AUTH MANAGER
// 10. INITIALIZE GOOGLE TASKS CLIENT
// 11. INITIALIZE SYNC ENGINE (stopped)
// 12. REGISTER IPC HANDLERS
// 13. CREATE MAIN WINDOW
// 14. WIRE EVENT BUS -> WINDOWS
// 15. CREATE TRAY
// 16. REGISTER GLOBAL HOTKEY
// 17. CHECK AUTH STATE + START SYNC

async function boot(): Promise<void> {
  throw new Error('NotImplemented: main.boot -- Skill 11');
}

// Suppress unused warnings -- these are called from boot() when implemented
void createMainWindow;
void createQuickAddWindow;
void wireEventBusToWindows;
void createTray;
void registerGlobalHotkey;
void boot;
