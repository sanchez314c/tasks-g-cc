# TaskDeck

Premium Google Tasks desktop client for Linux. Offline-first, sync-capable, keyboard-driven.

## Stack

- **Runtime**: Electron 43 (Chromium 134 + Node 22.x)
- **UI**: React 19 with split Context (tasks/sync/auth)
- **Database**: SQLite via better-sqlite3 (WAL mode, synchronous reads)
- **Validation**: Zod 4 for all IPC boundaries
- **Build**: electron-vite 5 + Vite 6 + TypeScript 7 (strict, zero any)
- **Test**: vitest 4 + @testing-library/react
- **Lint**: ESLint 10 + typescript-eslint (strictTypeChecked)

## Architecture

Three-process model: main (Node, SQLite, Google API, auth), preload (typed bridge), renderer (sandboxed React).

27 source files total. Full architecture at `.forge/FORGE_ARCHITECTURE.md`.

Module layout:
- `src/main/` - main process (db, auth, sync engine, Google Tasks client, IPC handlers, event bus)
- `src/shared/` - IPC types (Zod schemas, shared between main and renderer)
- `src/preload/` - contextBridge API surface
- `src/renderer/` - React app (views, components, state contexts, styles)

## Commands

```bash
npm run dev          # electron-vite dev server with HMR
npm run build        # production build
npm test             # vitest run (all tests)
npm run test:watch   # vitest watch mode
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
```

## Key Patterns

- **Offline-first**: All mutations write to SQLite immediately, then queue a PendingOp for server sync. UI reads from local cache only.
- **Atomic mutation+enqueue**: Every user action inserts/updates the cache row AND inserts a PendingOp in a single SQLite transaction.
- **Zod IPC contracts**: Every ipcMain.handle() validates the incoming payload with a Zod schema from `src/shared/ipc-types.ts`. No raw data crosses the process boundary.
- **No ORM**: 20+ hand-tuned SQL queries in repository.ts. Raw prepared statements, explicit transaction boundaries.
- **BYOK auth**: Users supply their own Google Cloud OAuth credentials. Tokens encrypted via Electron safeStorage.

## TDD Mandate

All code must have tests. Write failing tests first, then implement. Minimum 80% coverage. No exceptions for "simple" code.

## Design System

Uses Neo-Noir Glass Monitor design tokens from `src/renderer/styles/design-tokens.css`. Dark glass panels, teal accents, frameless window with custom title bar.
