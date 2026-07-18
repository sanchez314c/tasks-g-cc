/**
 * src/main/db.ts
 *
 * Database lifecycle. Opens database file, runs migrations, performs
 * integrity checks, and handles rebuild. Pure functional module (no class).
 */

import type Database from 'better-sqlite3';
import { TaskDeckError } from '../shared/ipc-types.js';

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

// ─── Public Interface ────────────────────────────────────────────────────────

/**
 * Open or create the database at the given path with WAL mode.
 * Applies WAL pragmas: journal_mode=WAL, synchronous=NORMAL,
 * foreign_keys=ON, busy_timeout=5000, cache_size=-8000 (8MB).
 */
export function openDatabase(_dbPath: string): Database.Database {
  throw new Error('NotImplemented: db.openDatabase -- Skill 11');
}

/**
 * Run all pending migrations (idempotent).
 * Migrations are numbered functions in an array. schema_version table
 * tracks current version. Runs all with version > current inside a
 * transaction, then updates schema_version.
 */
export function runMigrations(_db: Database.Database): void {
  throw new Error('NotImplemented: db.runMigrations -- Skill 11');
}

/**
 * PRAGMA integrity_check. Returns true if clean.
 */
export function integrityCheck(_db: Database.Database): boolean {
  throw new Error('NotImplemented: db.integrityCheck -- Skill 11');
}

/**
 * Rebuild: close db, rename db+wal+shm to .corrupt.{timestamp},
 * open fresh, run migrations, return new handle.
 * Caller must stop SyncEngine before calling.
 */
export function rebuildDatabase(
  _db: Database.Database,
  _dbPath: string,
): Database.Database {
  throw new Error('NotImplemented: db.rebuildDatabase -- Skill 11');
}
