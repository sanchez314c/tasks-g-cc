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

import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  session,
  shell,
  nativeImage,
} from 'electron';
import { join } from 'node:path';
import { platform } from 'node:process';

import { EventBus } from './event-bus.js';
import { AuthManager } from './auth.js';
import { GoogleTasksClient } from './google-tasks-client.js';
import { SyncEngine } from './sync-engine.js';
import { openDatabase, runMigrations, integrityCheck, rebuildDatabase } from './db.js';
import * as repo from './repository.js';
import {
  registerIpcHandlers,
  MAIN_WINDOW_CHANNELS,
  QUICK_ADD_CHANNELS,
} from './ipc-handlers.js';
import type { WindowCapability } from './ipc-handlers.js';

// ─── Constants ──────────────────────────────────────────────────────────────

const APP_NAME = 'TaskDeck';

// ─── Module State ───────────────────────────────────────────────────────────

let mainWindow: BrowserWindow | null = null;
let quickAddWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let trayAvailable = false;

// Set during boot, used during shutdown
let dbHandle: import('better-sqlite3').Database | null = null;
let syncEngineRef: SyncEngine | null = null;
let isQuitting = false;

// ─── Pure Functions (exported for testing) ──────────────────────────────────

/** Build the Content Security Policy header value. */
export function buildCSPHeader(): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "img-src 'self' data:",
  ].join('; ');
}

/** Parse window bounds and maximized state from stored settings. */
export function parseWindowBounds(
  boundsJson: string | undefined,
  maximizedJson: string | undefined,
): { bounds: Electron.Rectangle | null; maximized: boolean } {
  let bounds: Electron.Rectangle | null = null;
  let maximized = false;

  if (boundsJson !== undefined) {
    try {
      bounds = JSON.parse(boundsJson) as Electron.Rectangle;
    } catch {
      // Ignore invalid JSON
    }
  }

  if (maximizedJson !== undefined) {
    try {
      maximized = JSON.parse(maximizedJson) as boolean;
    } catch {
      // Ignore
    }
  }

  return { bounds, maximized };
}

// ─── CSP Installation ───────────────────────────────────────────────────────

function installCSP(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [buildCSPHeader()],
      },
    });
  });
}

// ─── Navigation Denial ──────────────────────────────────────────────────────

/** Allowlisted HTTPS domains for shell.openExternal. */
const EXTERNAL_URL_ALLOWLIST: ReadonlySet<string> = new Set([
  'accounts.google.com',
  'myaccount.google.com',
  'support.google.com',
  'console.cloud.google.com',
]);

/** Check if a URL is safe for shell.openExternal. */
export function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return EXTERNAL_URL_ALLOWLIST.has(parsed.hostname);
  } catch {
    return false;
  }
}

function denyNavigation(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (e) => {
      e.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' as const };
    });
  });
}

// ─── Window Capabilities ────────────────────────────────────────────────────

function getWindowCapabilities(): WindowCapability[] {
  const caps: WindowCapability[] = [];
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    caps.push({
      windowId: mainWindow.webContents.id,
      channels: new Set(MAIN_WINDOW_CHANNELS),
    });
  }
  if (quickAddWindow !== null && !quickAddWindow.isDestroyed()) {
    caps.push({
      windowId: quickAddWindow.webContents.id,
      channels: new Set(QUICK_ADD_CHANNELS),
    });
  }
  return caps;
}

// ─── Web Preferences ────────────────────────────────────────────────────────

function getWebPreferences(): Electron.WebPreferences {
  return {
    sandbox: false, // ESM (.mjs) preload requires a non-sandboxed renderer
    contextIsolation: true,
    nodeIntegration: false,
    preload: join(__dirname, '../preload/preload.mjs'),
    webSecurity: true,
  };
}

// ─── Window Creation ────────────────────────────────────────────────────────

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 750,
    minWidth: 600,
    minHeight: 400,
    title: APP_NAME,
    frame: false,
    transparent: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: getWebPreferences(),
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  // Deny in-window navigation
  win.webContents.on('will-navigate', (e) => {
    e.preventDefault();
  });

  // External URLs via shell.openExternal with domain allowlist
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' as const };
  });

  // Load renderer
  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl !== undefined && rendererUrl !== '') {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function createQuickAddWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 500,
    height: 120,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: getWebPreferences(),
  });

  // Load quick-add view via hash route
  const qaRendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (qaRendererUrl !== undefined && qaRendererUrl !== '') {
    void win.loadURL(`${qaRendererUrl}#/quick-add`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: '/quick-add',
    });
  }

  return win;
}

// ─── Quick-Add Toggle ───────────────────────────────────────────────────────

function toggleQuickAdd(): void {
  if (quickAddWindow !== null && !quickAddWindow.isDestroyed()) {
    if (quickAddWindow.isVisible()) {
      quickAddWindow.hide();
    } else {
      quickAddWindow.show();
      quickAddWindow.focus();
    }
  } else {
    // DR-22: lazy-create on first use
    quickAddWindow = createQuickAddWindow();
    quickAddWindow.once('ready-to-show', () => {
      quickAddWindow?.show();
      quickAddWindow?.focus();
    });
  }
}

// ─── EventBus -> Windows Wiring ─────────────────────────────────────────────

function wireEventBusToWindows(bus: EventBus, syncEngine: SyncEngine): void {
  // Push event forwarding is handled by registerIpcHandlers.
  // This function wires focus/blur events for adaptive polling
  // and auth state changes for sync lifecycle.

  bus.on('auth:state-changed', (state) => {
    if (state.status === 'authenticated') {
      void syncEngine.reconcileUncertainCreates().then(() => {
        syncEngine.start();
      });
    } else if (state.status === 'revoked') {
      void syncEngine.stop();
    } else if (state.status === 'unauthenticated') {
      void syncEngine.stop();
      if (dbHandle !== null) {
        repo.clearAllSyncCursors(dbHandle);
      }
    }
  });
}

// ─── Tray ───────────────────────────────────────────────────────────────────

function createTray(): Tray | null {
  try {
    const icon = nativeImage.createEmpty();
    const newTray = new Tray(icon);

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Quick Add',
        click: () => { toggleQuickAdd(); },
      },
      {
        label: 'Show TaskDeck',
        click: () => {
          if (mainWindow !== null) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          // Ensure close event goes through as quit, not hide-to-tray
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    newTray.setToolTip(APP_NAME);
    newTray.setContextMenu(contextMenu);
    trayAvailable = true;
    return newTray;
  } catch {
    // DR-10: Tray creation can fail on GNOME without AppIndicator extension.
    // Fallback: close quits the app instead of hiding to tray.
    trayAvailable = false;
    return null;
  }
}

// ─── Global Hotkey ──────────────────────────────────────────────────────────

function registerGlobalHotkey(accelerator: string): boolean {
  try {
    return globalShortcut.register(accelerator, () => {
      toggleQuickAdd();
    });
  } catch {
    return false;
  }
}

// ─── Graceful Shutdown ──────────────────────────────────────────────────────

function setupShutdown(): void {
  app.on('before-quit', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      isQuitting = true;

      void (async () => {
        // 1. Unregister global hotkey
        globalShortcut.unregisterAll();

        // 2. Stop sync engine (waits for current cycle)
        if (syncEngineRef !== null) {
          await syncEngineRef.stop();
        }

        // 3. Persist window state
        if (
          mainWindow !== null &&
          !mainWindow.isDestroyed() &&
          dbHandle !== null
        ) {
          const bounds = mainWindow.getBounds();
          const maximized = mainWindow.isMaximized();
          repo.setSetting(dbHandle, 'window_bounds', JSON.stringify(bounds));
          repo.setSetting(dbHandle, 'window_maximized', JSON.stringify(maximized));
        }

        // 4. Close database
        if (dbHandle !== null) {
          dbHandle.close();
          dbHandle = null;
        }

        // 5. Destroy tray
        if (tray !== null) {
          tray.destroy();
          tray = null;
        }

        app.quit();
      })();
    }
  });
}

// ─── Boot Sequence (Architecture Section 8) ─────────────────────────────────

async function boot(): Promise<void> {
  // Step 2: Install CSP
  installCSP();

  // Step 3: Deny navigation + window opens
  denyNavigation();

  // Step 4: Open database
  const dbPath = join(app.getPath('userData'), 'taskdeck.db');
  let db = openDatabase(dbPath);

  // Step 5: Run migrations
  runMigrations(db);

  // Step 6: Integrity check
  const clean = integrityCheck(db);
  if (!clean) {
    db = rebuildDatabase(db, dbPath);
  }

  // Step 7: Reset stranded ops
  repo.resetStrandedOps(db);

  // Save db handle for shutdown
  dbHandle = db;

  // Step 8: Initialize EventBus
  const bus = new EventBus();

  // Step 9: Initialize AuthManager
  const authManager = new AuthManager(bus);

  // Step 10: Initialize GoogleTasksClient
  const client = new GoogleTasksClient(() => authManager.getAccessToken());

  // Step 11: Initialize SyncEngine (stopped)
  const syncEngine = new SyncEngine(client, repo, db, bus, authManager);
  syncEngineRef = syncEngine;

  // Step 12: Register IPC handlers
  registerIpcHandlers({
    db,
    authManager,
    syncEngine,
    bus,
    getWindowCapabilities,
  });

  // Step 13: Create main window
  mainWindow = createMainWindow();

  // Restore window state from settings
  const boundsJson = repo.getSetting(db, 'window_bounds');
  const maximizedJson = repo.getSetting(db, 'window_maximized');
  const { bounds, maximized } = parseWindowBounds(boundsJson, maximizedJson);
  if (bounds !== null) {
    mainWindow.setBounds(bounds);
  }
  if (maximized) {
    mainWindow.maximize();
  }

  // DR-10: Close behavior depends on tray availability
  mainWindow.on('close', (e) => {
    if (!isQuitting && trayAvailable) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  // Focus/blur for adaptive sync polling
  mainWindow.on('focus', () => { syncEngine.setFocused(true); });
  mainWindow.on('blur', () => { syncEngine.setFocused(false); });

  // Step 14: Wire EventBus -> windows
  wireEventBusToWindows(bus, syncEngine);

  // Step 15: Create tray
  tray = createTray();

  // Step 16: Register global hotkey
  const hotkeyRaw = repo.getSetting(db, 'global_hotkey');
  let hotkey = 'CommandOrControl+Shift+T';
  if (hotkeyRaw !== undefined) {
    try {
      hotkey = JSON.parse(hotkeyRaw) as string;
    } catch {
      // Use default
    }
  }
  registerGlobalHotkey(hotkey);

  // Step 17: Check auth state + start sync
  if (authManager.isAuthenticated()) {
    await syncEngine.reconcileUncertainCreates();
    syncEngine.start();
  }

  // Setup graceful shutdown
  setupShutdown();
}

// ─── Entry Point ────────────────────────────────────────────────────────────

// Linux transparency support (must be before app.whenReady)
if (platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
}

// app.setName BEFORE any getPath call (Linux userData path depends on it)
app.setName(APP_NAME);

// Step 1: Single-instance lock
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow !== null) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(boot);
}
