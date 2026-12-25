import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT_BOARD_ID = 'root';
export const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'] as const;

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

  migrateAndSeed(db);
  return db;
}

export function migrateAndSeed(db: DatabaseSync): void {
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
    const hasLinkCols = entriesMeta.sql.includes('embed_url');
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      // Idempotent migration adding is_favorite to existing entries & columns tables
  const entryCols = db.prepare('PRAGMA table_info(entries)').all() as Array<{ name: string }>;
  if (!entryCols.some((c) => c.name === 'is_favorite')) {
    db.exec('ALTER TABLE entries ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;');
  }
  const colCols = db.prepare('PRAGMA table_info(columns)').all() as Array<{ name: string }>;
  if (!colCols.some((c) => c.name === 'is_favorite')) {
    db.exec('ALTER TABLE columns ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;');
  }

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
          ${
            hasLinkCols
              ? `INSERT INTO entries_new (id, column_id, type, title, description, position, url, preview_image, site_name, embed_url, created_at, updated_at)
                 SELECT id, column_id, type, title, description, position, url, preview_image, site_name, embed_url, created_at, updated_at FROM entries;`
              : `INSERT INTO entries_new (id, column_id, type, title, description, position, created_at, updated_at)
                 SELECT id, column_id, type, title, description, position, created_at, updated_at FROM entries;`
          }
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

  withTransaction(db, () => {
    const existingRoot = db
      .prepare('SELECT id FROM entries WHERE id = ?')
      .get(ROOT_BOARD_ID) as { id: string } | undefined;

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
      db.prepare(
        `INSERT INTO app_meta (key, value) VALUES ('seeded_default_template', '1')`,
      ).run();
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
