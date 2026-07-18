import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDatabase, runMigrations, integrityCheck, rebuildDatabase } from '../db.js';
import type Database from 'better-sqlite3';

describe('db', () => {
  // ── openDatabase ─────────────────────────────────────────────────────

  describe('openDatabase', () => {
    it('returns a Database instance for in-memory db', () => {
      const db = openDatabase(':memory:');
      expect(db).toBeDefined();
      expect(typeof db.prepare).toBe('function');
      db.close();
    });

    it('sets WAL pragmas on file-based db', () => {
      const dir = mkdtempSync(join(tmpdir(), 'taskdeck-test-'));
      const dbPath = join(dir, 'test.db');
      try {
        const db = openDatabase(dbPath);
        const mode = db.pragma('journal_mode', { simple: true }) as string;
        expect(mode).toBe('wal');

        const sync = db.pragma('synchronous', { simple: true }) as number;
        expect(sync).toBe(1); // NORMAL = 1

        const fk = db.pragma('foreign_keys', { simple: true }) as number;
        expect(fk).toBe(1);

        const timeout = db.pragma('busy_timeout', { simple: true }) as number;
        expect(timeout).toBe(5000);

        const cache = db.pragma('cache_size', { simple: true }) as number;
        expect(cache).toBe(-8000);

        db.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('creates file on disk for file-based path', () => {
      const dir = mkdtempSync(join(tmpdir(), 'taskdeck-test-'));
      const dbPath = join(dir, 'test.db');
      try {
        const db = openDatabase(dbPath);
        expect(existsSync(dbPath)).toBe(true);
        db.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  // ── runMigrations ────────────────────────────────────────────────────

  describe('runMigrations', () => {
    let db: Database.Database;

    beforeEach(() => {
      db = openDatabase(':memory:');
    });

    afterEach(() => {
      db.close();
    });

    it('creates schema_version table with version 1', () => {
      runMigrations(db);
      const row = db.prepare('SELECT version FROM schema_version').get() as
        | { version: number }
        | undefined;
      expect(row).toBeDefined();
      expect(row!.version).toBe(1);
    });

    it('creates all 7 tables', () => {
      runMigrations(db);
      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as { name: string }[];
      const names = tables.map((t) => t.name).sort();
      expect(names).toEqual([
        'conflicts',
        'pending_ops',
        'schema_version',
        'settings',
        'sync_cursors',
        'tasklists',
        'tasks',
      ]);
    });

    it('creates 9 indexes', () => {
      runMigrations(db);
      const indexes = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name",
        )
        .all() as { name: string }[];
      expect(indexes.length).toBe(9);
    });

    it('inserts 5 default settings', () => {
      runMigrations(db);
      const settings = db.prepare('SELECT * FROM settings').all() as {
        key: string;
        value: string;
      }[];
      expect(settings.length).toBe(5);
      const map = new Map(settings.map((s) => [s.key, s.value]));
      expect(map.get('poll_interval_focused')).toBe('30');
      expect(map.get('poll_interval_unfocused')).toBe('300');
      expect(map.get('show_completed')).toBe('true');
      expect(map.get('auto_start')).toBe('false');
      expect(map.get('global_hotkey')).toBe('"CommandOrControl+Shift+T"');
    });

    it('is idempotent -- calling twice does not error or duplicate', () => {
      runMigrations(db);
      expect(() => { runMigrations(db); }).not.toThrow();
      const row = db.prepare('SELECT version FROM schema_version').get() as {
        version: number;
      };
      expect(row.version).toBe(1);
      // Settings not duplicated
      const count = db.prepare('SELECT COUNT(*) as c FROM settings').get() as {
        c: number;
      };
      expect(count.c).toBe(5);
    });
  });

  // ── integrityCheck ───────────────────────────────────────────────────

  describe('integrityCheck', () => {
    it('returns true for healthy db', () => {
      const db = openDatabase(':memory:');
      runMigrations(db);
      expect(integrityCheck(db)).toBe(true);
      db.close();
    });
  });

  // ── rebuildDatabase ──────────────────────────────────────────────────

  describe('rebuildDatabase', () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'taskdeck-rebuild-'));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('creates a fresh database with migrations run', () => {
      const dbPath = join(dir, 'taskdeck.db');
      const db = openDatabase(dbPath);
      runMigrations(db);

      // Insert some data that should be gone after rebuild
      db.prepare(
        "INSERT INTO tasklists (id, title) VALUES ('old-id', 'Old List')",
      ).run();

      const newDb = rebuildDatabase(db, dbPath);
      const row = newDb
        .prepare('SELECT version FROM schema_version')
        .get() as { version: number };
      expect(row.version).toBe(1);

      // Old data should be gone
      const lists = newDb.prepare('SELECT * FROM tasklists').all();
      expect(lists.length).toBe(0);

      newDb.close();
    });

    it('renames old db file to .corrupt.{timestamp}', () => {
      const dbPath = join(dir, 'taskdeck.db');
      const db = openDatabase(dbPath);
      runMigrations(db);

      const newDb = rebuildDatabase(db, dbPath);
      const files = readdirSync(dir);
      const corruptFiles = files.filter((f) => f.includes('.corrupt.'));
      expect(corruptFiles.length).toBeGreaterThanOrEqual(1);
      newDb.close();
    });

    it('REFUSES rebuild when pending_ops is non-empty (DR guard)', () => {
      const dbPath = join(dir, 'taskdeck.db');
      const db = openDatabase(dbPath);
      runMigrations(db);

      // Insert a pending op directly
      db.prepare(
        `INSERT INTO pending_ops (id, entity_type, entity_id, op_type, payload)
         VALUES ('test-op', 'task', 'test-entity', 'CREATE', '{}')`,
      ).run();

      expect(() => rebuildDatabase(db, dbPath)).toThrow(/pending/i);

      // DB should still be usable (not closed on guard failure)
      const count = db
        .prepare('SELECT COUNT(*) as c FROM pending_ops')
        .get() as { c: number };
      expect(count.c).toBe(1);
      db.close();
    });
  });

  // ── transaction semantics ────────────────────────────────────────────

  describe('transaction semantics', () => {
    it('db.transaction rolls back on error', () => {
      const db = openDatabase(':memory:');
      runMigrations(db);

      try {
        db.transaction(() => {
          db.prepare(
            "INSERT INTO settings (key, value) VALUES ('rollback_test', 'yes')",
          ).run();
          throw new Error('force rollback');
        })();
      } catch {
        // expected
      }

      const row = db
        .prepare("SELECT value FROM settings WHERE key = 'rollback_test'")
        .get();
      expect(row).toBeUndefined();
      db.close();
    });
  });
});
