import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT_BOARD_ID = 'root';
export const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'] as const;
export const LATEST_SCHEMA_VERSION = 3;

let singleton: DatabaseSync | null = null;

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error if transaction already closed
    }
    throw err;
  }
}

const ARGON2_MEMORY = 65536; // 64 MiB
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_PARAM_PREFIX = `$argon2id$v=19$m=${ARGON2_MEMORY},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$`;

function fromBase64NoPad(value: string): Buffer {
  return Buffer.from(value, 'base64');
}

function toBase64NoPad(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/g, '');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.argon2Sync('argon2id', {
    message: password,
    nonce: salt,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
    memory: ARGON2_MEMORY,
    passes: ARGON2_PASSES,
  });
  return `${ARGON2_PARAM_PREFIX}${toBase64NoPad(salt)}$${toBase64NoPad(hash)}`;
}

export function needsPasswordRehash(stored: string): boolean {
  return !stored.startsWith(ARGON2_PARAM_PREFIX);
}

export function verifyPassword(password: string, stored: string): boolean {
  if (stored.startsWith('$argon2id$')) {
    // Format: $argon2id$v=19$m=<mem>,t=<passes>,p=<parallelism>$<salt-b64>$<hash-b64>
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19') return false;
    const paramMatch = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(parts[3]);
    if (!paramMatch) return false;
    const memory = Number(paramMatch[1]);
    const passes = Number(paramMatch[2]);
    const parallelism = Number(paramMatch[3]);
    if (!memory || !passes || !parallelism) return false;
    const salt = fromBase64NoPad(parts[4]);
    const expected = fromBase64NoPad(parts[5]);
    if (salt.length < 8 || expected.length < 16) return false;
    try {
      const actual = crypto.argon2Sync('argon2id', {
        message: password,
        nonce: salt,
        parallelism,
        tagLength: expected.length,
        memory,
        passes,
      });
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  // Legacy scrypt fallback for seamless migration of existing accounts
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function openDatabase(dbPath: string): DatabaseSync {
  const isMemory = dbPath === ':memory:';
  if (!isMemory) {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  migrateAndSeed(db, isMemory ? undefined : path.resolve(dbPath));
  return db;
}

function getSchemaVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  return Number(row?.user_version ?? 0);
}

function backupBeforeMigration(db: DatabaseSync, dbPath: string, fromVersion: number): void {
  if (!fs.existsSync(dbPath)) return;
  const hasTables = db
    .prepare(`SELECT 1 AS hit FROM sqlite_master WHERE type = 'table' AND name = 'entries' LIMIT 1`)
    .get() as { hit: number } | undefined;
  if (!hasTables) return;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${dbPath}.bak-v${fromVersion}-${stamp}`;
  const escaped = backupPath.replace(/'/g, "''");
  try {
    db.exec(`VACUUM INTO '${escaped}'`);
    console.log(`[matryo] Backed up database before migration to ${backupPath}`);
  } catch (err) {
    throw new Error(
      `Failed to back up database to ${backupPath} before migrating from v${fromVersion} to v${LATEST_SCHEMA_VERSION}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

const PRE_IMPORT_BACKUP_RE = /^pre-import-[\dTZ-]+\.db$/;
const PRE_IMPORT_BACKUPS_KEPT = 5;

/**
 * Writes a snapshot of the database to `backups/` next to it before an import replaces the
 * workspace, keeping the newest few. Returns null for in-memory databases.
 */
export function backupBeforeImport(db: DatabaseSync): string | null {
  const dbPath = db.location();
  if (!dbPath) return null;
  const dir = path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(dir, `pre-import-${stamp}.db`);
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);

  const old = fs
    .readdirSync(dir)
    .filter((name) => PRE_IMPORT_BACKUP_RE.test(name))
    .sort()
    .slice(0, -PRE_IMPORT_BACKUPS_KEPT);
  for (const name of old) fs.rmSync(path.join(dir, name), { force: true });
  return target;
}

export function migrateAndSeed(db: DatabaseSync, dbFilePath?: string): void {
  const currentVersion = getSchemaVersion(db);
  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${currentVersion} is newer than this Matryo build supports (${LATEST_SCHEMA_VERSION}). Upgrade Matryo before opening this database.`,
    );
  }
  if (dbFilePath && currentVersion < LATEST_SCHEMA_VERSION) {
    backupBeforeMigration(db, dbFilePath, currentVersion);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS entries (
      id TEXT PRIMARY KEY,
      column_id TEXT REFERENCES columns(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('card', 'board', 'link', 'collection')),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0,
      url TEXT,
      preview_image TEXT,
      site_name TEXT,
      embed_url TEXT,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (
        (id = 'root' AND type = 'board' AND column_id IS NULL) OR
        (id != 'root' AND column_id IS NOT NULL)
      )
    );

    CREATE TABLE IF NOT EXISTS columns (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      columns_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_columns_board_pos ON columns(board_id, position);
    CREATE INDEX IF NOT EXISTS idx_entries_column_pos ON entries(column_id, position);
  `);

  // Idempotent migration for existing databases missing 'link' / 'collection' or preview columns
  const entriesMeta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'entries'`)
    .get() as { sql: string } | undefined;
  if (
    entriesMeta &&
    (!entriesMeta.sql.includes("'link'") ||
      !entriesMeta.sql.includes("'collection'") ||
      !entriesMeta.sql.includes('embed_url'))
  ) {
    const existingCols = new Set(
      (db.prepare('PRAGMA table_info(entries)').all() as Array<{ name: string }>).map(
        (c) => c.name,
      ),
    );
    const copyCols = [
      'id',
      'column_id',
      'type',
      'title',
      'description',
      'position',
      'url',
      'preview_image',
      'site_name',
      'embed_url',
      'is_favorite',
      'created_at',
      'updated_at',
    ].filter((c) => existingCols.has(c));
    const colList = copyCols.join(', ');

    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(db, () => {
        db.exec(`
          CREATE TABLE entries_new (
            id TEXT PRIMARY KEY,
            column_id TEXT REFERENCES columns(id) ON DELETE CASCADE,
            type TEXT NOT NULL CHECK (type IN ('card', 'board', 'link', 'collection')),
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            url TEXT,
            preview_image TEXT,
            site_name TEXT,
            embed_url TEXT,
            is_favorite INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            CHECK (
              (id = 'root' AND type = 'board' AND column_id IS NULL) OR
              (id != 'root' AND column_id IS NOT NULL)
            )
          );
          INSERT INTO entries_new (${colList})
            SELECT ${colList} FROM entries;
          DROP TABLE entries;
          ALTER TABLE entries_new RENAME TO entries;
          CREATE INDEX IF NOT EXISTS idx_entries_column_pos ON entries(column_id, position);
        `);
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Idempotent migration adding is_favorite to existing entries & columns tables
  const entryCols = db.prepare('PRAGMA table_info(entries)').all() as Array<{ name: string }>;
  if (!entryCols.some((c) => c.name === 'is_favorite')) {
    db.exec('ALTER TABLE entries ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;');
  }
  const colCols = db.prepare('PRAGMA table_info(columns)').all() as Array<{ name: string }>;
  if (!colCols.some((c) => c.name === 'is_favorite')) {
    db.exec('ALTER TABLE columns ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;');
  }

  if (getSchemaVersion(db) < 1) {
    db.exec('PRAGMA user_version = 1;');
  }

  // Migration v2: FTS5 full-text search index across entries
  if (getSchemaVersion(db) < 2) {
    withTransaction(db, () => {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
          id UNINDEXED,
          title,
          description,
          url,
          site_name,
          tokenize = 'unicode61 remove_diacritics 2'
        );

        DROP TRIGGER IF EXISTS entries_fts_ai;
        DROP TRIGGER IF EXISTS entries_fts_ad;
        DROP TRIGGER IF EXISTS entries_fts_au;

        CREATE TRIGGER entries_fts_ai AFTER INSERT ON entries BEGIN
          INSERT INTO entries_fts(id, title, description, url, site_name)
          VALUES (new.id, new.title, new.description, COALESCE(new.url, ''), COALESCE(new.site_name, ''));
        END;

        CREATE TRIGGER entries_fts_ad AFTER DELETE ON entries BEGIN
          DELETE FROM entries_fts WHERE id = old.id;
        END;

        CREATE TRIGGER entries_fts_au AFTER UPDATE OF title, description, url, site_name ON entries BEGIN
          DELETE FROM entries_fts WHERE id = old.id;
          INSERT INTO entries_fts(id, title, description, url, site_name)
          VALUES (new.id, new.title, new.description, COALESCE(new.url, ''), COALESCE(new.site_name, ''));
        END;

        DELETE FROM entries_fts;
        INSERT INTO entries_fts(id, title, description, url, site_name)
        SELECT id, title, description, COALESCE(url, ''), COALESCE(site_name, '') FROM entries;
      `);
      db.exec('PRAGMA user_version = 2;');
    });
  }

  // Migration v3: due dates, archive, revisions, labels, trash, and a search index keyed by integer
  // docid. entries has a TEXT primary key, so its implicit rowid may change on VACUUM (which the
  // backups use). entry_search_docs therefore owns the stable docid.
  if (getSchemaVersion(db) < 3) {
    withTransaction(db, () => {
      db.exec(`
        ALTER TABLE entries ADD COLUMN due_date TEXT;
        ALTER TABLE entries ADD COLUMN archived_at TEXT;
        ALTER TABLE entries ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

        CREATE TABLE labels (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE COLLATE NOCASE,
          color TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE entry_labels (
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
          PRIMARY KEY (entry_id, label_id)
        ) WITHOUT ROWID;
        CREATE INDEX idx_entry_labels_label ON entry_labels(label_id);

        CREATE TABLE trash (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('entry', 'column')),
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          location TEXT NOT NULL DEFAULT '',
          origin_board_id TEXT NOT NULL,
          origin_column_id TEXT,
          origin_position INTEGER NOT NULL DEFAULT 0,
          item_count INTEGER NOT NULL DEFAULT 0,
          payload_json TEXT NOT NULL,
          deleted_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        DROP TRIGGER IF EXISTS entries_fts_ai;
        DROP TRIGGER IF EXISTS entries_fts_ad;
        DROP TRIGGER IF EXISTS entries_fts_au;
        DROP TABLE entries_fts;

        CREATE TABLE entry_search_docs (
          docid INTEGER PRIMARY KEY,
          entry_id TEXT NOT NULL UNIQUE
        );
        CREATE VIRTUAL TABLE entries_fts USING fts5(
          title,
          description,
          url,
          site_name,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        INSERT INTO entry_search_docs (entry_id) SELECT id FROM entries;
        INSERT INTO entries_fts (rowid, title, description, url, site_name)
          SELECT d.docid, e.title, e.description, COALESCE(e.url, ''), COALESCE(e.site_name, '')
          FROM entries e JOIN entry_search_docs d ON d.entry_id = e.id;

        CREATE TRIGGER entries_fts_ai AFTER INSERT ON entries BEGIN
          INSERT INTO entry_search_docs (entry_id) VALUES (new.id);
          INSERT INTO entries_fts (rowid, title, description, url, site_name)
            SELECT docid, new.title, new.description, COALESCE(new.url, ''), COALESCE(new.site_name, '')
            FROM entry_search_docs WHERE entry_id = new.id;
        END;
        CREATE TRIGGER entries_fts_ad AFTER DELETE ON entries BEGIN
          DELETE FROM entries_fts
            WHERE rowid = (SELECT docid FROM entry_search_docs WHERE entry_id = old.id);
          DELETE FROM entry_search_docs WHERE entry_id = old.id;
        END;
        CREATE TRIGGER entries_fts_au AFTER UPDATE OF title, description, url, site_name ON entries BEGIN
          UPDATE entries_fts
            SET title = new.title, description = new.description,
                url = COALESCE(new.url, ''), site_name = COALESCE(new.site_name, '')
            WHERE rowid = (SELECT docid FROM entry_search_docs WHERE entry_id = new.id);
        END;
      `);
      db.exec('PRAGMA user_version = 3;');
    });
  }

  withTransaction(db, () => {
    const existingRoot = db.prepare('SELECT id FROM entries WHERE id = ?').get(ROOT_BOARD_ID) as
      { id: string } | undefined;

    if (!existingRoot) {
      db.prepare(
        `INSERT INTO entries (id, column_id, type, title, description, position)
         VALUES (?, NULL, 'board', 'Home', 'Your top-level Matryo workspace.', 0)`,
      ).run(ROOT_BOARD_ID);

      const insertCol = db.prepare(
        `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, ?, ?)`,
      );
      DEFAULT_COLUMNS.forEach((title, idx) => {
        insertCol.run(crypto.randomUUID(), ROOT_BOARD_ID, title, idx);
      });
    }

    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
    const envUser = process.env.MATRYO_USERNAME?.trim();
    const envPassword = process.env.MATRYO_PASSWORD;
    if (userCount.count === 0 && envUser && envPassword && envPassword.length >= 8) {
      db.prepare(`INSERT INTO users (id, username, password_hash) VALUES (1, ?, ?)`).run(
        envUser,
        hashPassword(envPassword),
      );
    }

    // Seed starter Kanban template once (so deleting all templates later is respected)
    const seededTemplate = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'seeded_default_template'`)
      .get() as { value: string } | undefined;
    if (!seededTemplate) {
      db.prepare(
        `INSERT INTO templates (id, name, description, columns_json)
         VALUES (?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        'Kanban',
        'Classic three-column workflow',
        JSON.stringify([...DEFAULT_COLUMNS]),
      );
      db.prepare(`INSERT INTO app_meta (key, value) VALUES ('seeded_default_template', '1')`).run();
    }

    // Prune expired sessions on startup
    db.prepare(`DELETE FROM sessions WHERE datetime(expires_at) <= datetime('now')`).run();
  });
}

export function getDb(): DatabaseSync {
  if (!singleton) {
    const dbPath = process.env.DATABASE_PATH?.trim() || './data/matryo.db';
    singleton = openDatabase(dbPath);
  }
  return singleton;
}
