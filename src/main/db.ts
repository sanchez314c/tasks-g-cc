/**
 * src/main/db.ts
 *
 * Database lifecycle. Opens database file, runs migrations, performs
 * integrity checks, and handles rebuild. Pure functional module (no class).
 */

import Database from 'better-sqlite3';
import { existsSync, renameSync } from 'node:fs';
import { MIGRATION_001, TaskDeckError } from '../shared/ipc-types.js';

// ─── Database Error Classes ──────────────────────────────────────────────────

export class DatabaseError extends TaskDeckError {
  constructor(message: string, code: string) {
    super(message, code, false);
    this.name = 'DatabaseError';
  }
}

export class DatabaseCorruptionError extends DatabaseError {
  constructor() {
    super('Database integrity check failed', 'DB_CORRUPT');
    this.name = 'DatabaseCorruptionError';
  }
}

export class DatabaseFullError extends DatabaseError {
  constructor() {
    super('Database disk full (SQLITE_FULL)', 'DB_FULL');
    this.name = 'DatabaseFullError';
  }
}

// ─── Migration Registry ─────────────────────────────────────────────────────

const migrations: ((db: Database.Database) => void)[] = [
  // Migration 001: Initial schema
  (db: Database.Database) => {
    db.exec(MIGRATION_001);
  },
];

// ─── Public Interface ────────────────────────────────────────────────────────

/**
 * Open or create the database at the given path with WAL mode.
 * Applies WAL pragmas: journal_mode=WAL, synchronous=NORMAL,
 * foreign_keys=ON, busy_timeout=5000, cache_size=-8000 (8MB).
 */
export function openDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('cache_size = -8000');

  return db;
}

/**
 * Run all pending migrations (idempotent).
 * Migrations are numbered functions in an array. schema_version table
 * tracks current version. Runs all with version > current inside a
 * transaction, then updates schema_version.
 */
export function runMigrations(db: Database.Database): void {
  // Check if schema_version table exists
  const tableExists = db
    .prepare(
      "SELECT COUNT(*) as c FROM sqlite_master WHERE type='table' AND name='schema_version'",
    )
    .get() as { c: number };

  let currentVersion = 0;
  if (tableExists.c > 0) {
    const row = db
      .prepare('SELECT version FROM schema_version LIMIT 1')
      .get() as { version: number } | undefined;
    if (row) {
      currentVersion = row.version;
    }
  }

  // Run pending migrations
  for (let i = currentVersion; i < migrations.length; i++) {
    const migration = migrations[i];
    if (migration) {
      db.transaction(() => {
        migration(db);
        // Migration 001 creates schema_version and inserts version=1 itself,
        // so only update for subsequent migrations
        if (i > 0) {
          db.prepare('UPDATE schema_version SET version = ?').run(i + 1);
        }
      })();
    }
  }
}

/**
 * PRAGMA integrity_check. Returns true if clean.
 */
export function integrityCheck(db: Database.Database): boolean {
  const result = db.pragma('integrity_check') as { integrity_check: string }[];
  const first = result[0];
  if (!first) return false;
  return first.integrity_check === 'ok';
}

/**
 * Rebuild: close db, rename db+wal+shm to .corrupt.{timestamp},
 * open fresh, run migrations, return new handle.
 *
 * DR guard: REFUSES to rebuild when pending_ops table has rows.
 * Caller must drain or discard pending ops first.
 */
export function rebuildDatabase(
  db: Database.Database,
  dbPath: string,
): Database.Database {
  // DR guard: check pending_ops before rebuild
  const pendingCount = db
    .prepare('SELECT COUNT(*) as c FROM pending_ops')
    .get() as { c: number };

  if (pendingCount.c > 0) {
    throw new DatabaseError(
      `Cannot rebuild database: ${String(pendingCount.c)} pending operations would be lost. Drain or discard them first.`,
      'DB_REBUILD_BLOCKED',
    );
  }

  // Close the current database handle
  db.close();

  // Timestamp for corrupt file naming
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  // Rename main db file
  if (existsSync(dbPath)) {
    renameSync(dbPath, `${dbPath}.corrupt.${timestamp}`);
  }

  // Rename WAL file if exists
  const walPath = `${dbPath}-wal`;
  if (existsSync(walPath)) {
    renameSync(walPath, `${walPath}.corrupt.${timestamp}`);
  }

  // Rename SHM file if exists
  const shmPath = `${dbPath}-shm`;
  if (existsSync(shmPath)) {
    renameSync(shmPath, `${shmPath}.corrupt.${timestamp}`);
  }

  // Open fresh database
  const freshDb = openDatabase(dbPath);
  runMigrations(freshDb);

  return freshDb;
}
