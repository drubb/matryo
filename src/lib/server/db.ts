import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import { shouldJobsStop } from './jobs.js';
import { migrateToV4 } from './migrate-v4.js';
import { hashPasswordSync } from './password.js';
import { insertUser } from './workspace.js';

export const LATEST_SCHEMA_VERSION = 23;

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
  // Without it, the content of deleted rows stays in the file until something else needs the space.
  db.exec('PRAGMA secure_delete = ON;');

  migrateAndSeed(db, isMemory ? undefined : path.resolve(dbPath));
  return db;
}

/** Rewrites the file without the space of deleted rows, and empties the log next to it. */
export function compactDatabase(db: DatabaseSync): void {
  db.exec('VACUUM;');
  const { busy } = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number };
  if (busy) throw new Error('Something else is reading the database');
}

/** How much of the search index is written in one step, which takes a few milliseconds. */
const INDEX_PAGES_PER_STEP = 200;

/**
 * Removes the words of deleted and changed entries from the search index, which only marks them as
 * deleted. This merges all parts of the index into a single one, with time for requests between the
 * steps. It does nothing if there is only one part already.
 */
export async function cleanSearchIndex(db: DatabaseSync): Promise<void> {
  const step = db.prepare(`INSERT INTO entries_fts (entries_fts, rank) VALUES ('merge', ?)`);
  const countChanges = db.prepare('SELECT total_changes() AS n');
  const changes = () => (countChanges.get() as { n: number }).n;
  // A negative number starts to merge all parts, and the other steps go on with it
  for (let pages = -INDEX_PAGES_PER_STEP; !shouldJobsStop(); pages = INDEX_PAGES_PER_STEP) {
    const before = changes();
    step.run(pages);
    // The command itself counts as one change
    if (changes() - before < 2) return;
    await setImmediate();
  }
}

/**
 * Empties all tables but those to keep. Runs inside a transaction of the caller. The search index
 * only marks words as deleted, so rebuilding the empty one removes them.
 */
export function emptyTables(db: DatabaseSync, keep: Set<string> = new Set()): void {
  const tables = listTables(db).filter(({ name }) => !keep.has(name));
  for (const { name } of tables) db.exec(`DELETE FROM main."${name}"`);
  db.exec(`INSERT INTO entries_fts (entries_fts) VALUES ('rebuild');`);
}

/** Lists the tables of this app, without those that SQLite manages itself. */
export function listTables(
  db: DatabaseSync,
  schema = 'main',
): Array<{ name: string; type: 'table' | 'virtual' }> {
  return db
    .prepare(
      // Without its documents, the triggers of the search index have nothing to do for each entry
      `SELECT name, type FROM pragma_table_list
       WHERE schema = ? AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
       ORDER BY name != 'entry_search_docs'`,
    )
    .all(schema) as Array<{ name: string; type: 'table' | 'virtual' }>;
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

/** Brings single-user databases of any age to schema version 3. */
function migrateToV3(db: DatabaseSync): void {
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

  if (currentVersion < 4) {
    migrateToV3(db);
    // Has no effect inside a transaction, so it is set around it.
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(db, () => {
        migrateToV4(db);
        db.exec('PRAGMA user_version = 4;');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Migration v5: people who can edit a shared board may undo their own deletions
  if (getSchemaVersion(db) < 5) {
    withTransaction(db, () => {
      db.exec(`
        ALTER TABLE trash ADD COLUMN deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
        CREATE INDEX idx_trash_deleted_by ON trash(deleted_by);
        PRAGMA user_version = 5;
      `);
    });
  }

  // Migration v6: assignees, comments, and the activity log
  if (getSchemaVersion(db) < 6) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE entry_assignees (
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          PRIMARY KEY (entry_id, user_id)
        ) WITHOUT ROWID;
        CREATE INDEX idx_entry_assignees_user ON entry_assignees(user_id);

        CREATE TABLE comments (
          id TEXT PRIMARY KEY,
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          -- Only set for imported comments of other people
          author_name TEXT NOT NULL DEFAULT '',
          body TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT
        );
        CREATE INDEX idx_comments_entry ON comments(entry_id, created_at);
        CREATE INDEX idx_comments_user ON comments(user_id);

        CREATE TABLE activity (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          board_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          kind TEXT NOT NULL,
          -- May be gone by now, so this is no reference
          subject_id TEXT NOT NULL,
          subject_type TEXT NOT NULL,
          title TEXT NOT NULL,
          detail_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX idx_activity_board ON activity(board_id);
        CREATE INDEX idx_activity_subject ON activity(subject_id);
        CREATE INDEX idx_activity_user ON activity(user_id);
        PRAGMA user_version = 6;
      `);
    });
  }

  // Migration v7: templates for everyone
  if (getSchemaVersion(db) < 7) {
    withTransaction(db, () => {
      db.exec(`
        ALTER TABLE templates ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0;
        PRAGMA user_version = 7;
      `);
    });
  }

  // Migration v8: several API tokens per user. The one from before was for the browser extension.
  if (getSchemaVersion(db) < 8) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE api_tokens_new (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          scope TEXT NOT NULL CHECK (scope IN ('extension', 'read', 'write')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          expires_at TEXT,
          last_used_at TEXT
        );
        INSERT INTO api_tokens_new (id, user_id, name, token_hash, scope, created_at)
          SELECT lower(hex(randomblob(16))), user_id, 'Browser extension', token_hash, 'extension',
            COALESCE(datetime(created_at), datetime('now'))
          FROM api_tokens;
        DROP TABLE api_tokens;
        ALTER TABLE api_tokens_new RENAME TO api_tokens;
        CREATE INDEX idx_api_tokens_user ON api_tokens(user_id);
        PRAGMA user_version = 8;
      `);
    });
  }

  // Migration v9: comments in the search index. FTS5 tables cannot get another column later.
  if (getSchemaVersion(db) < 9) {
    const commentsOf = (entryId: string) =>
      `COALESCE((SELECT group_concat(body, char(10)) FROM comments WHERE entry_id = ${entryId}), '')`;
    const syncComments = (event: string, entryId: string) => `
      CREATE TRIGGER comments_fts_${event.slice(0, 6).toLowerCase()} AFTER ${event} ON comments BEGIN
        UPDATE entries_fts SET comments = ${commentsOf(entryId)}
          WHERE rowid = (SELECT docid FROM entry_search_docs WHERE entry_id = ${entryId});
      END;`;
    withTransaction(db, () => {
      db.exec(`
        DROP TRIGGER entries_fts_ai;
        DROP TABLE entries_fts;
        CREATE VIRTUAL TABLE entries_fts USING fts5(
          title,
          description,
          url,
          site_name,
          comments,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        INSERT INTO entries_fts (rowid, title, description, url, site_name, comments)
          SELECT d.docid, e.title, e.description, COALESCE(e.url, ''), COALESCE(e.site_name, ''),
            ${commentsOf('e.id')}
          FROM entries e JOIN entry_search_docs d ON d.entry_id = e.id;

        -- The triggers for changed and deleted entries work as before
        CREATE TRIGGER entries_fts_ai AFTER INSERT ON entries BEGIN
          INSERT INTO entry_search_docs (entry_id) VALUES (new.id);
          INSERT INTO entries_fts (rowid, title, description, url, site_name, comments)
            SELECT docid, new.title, new.description, COALESCE(new.url, ''),
              COALESCE(new.site_name, ''), ''
            FROM entry_search_docs WHERE entry_id = new.id;
        END;
        ${syncComments('INSERT', 'new.entry_id')}
        ${syncComments('UPDATE OF body', 'new.entry_id')}
        ${syncComments('DELETE', 'old.entry_id')}
        PRAGMA user_version = 9;
      `);
    });
  }

  // Migration v10: API tokens for calendar feeds. SQLite cannot change a CHECK constraint.
  if (getSchemaVersion(db) < 10) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE api_tokens_new (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          scope TEXT NOT NULL CHECK (scope IN ('extension', 'read', 'write', 'calendar')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          expires_at TEXT,
          last_used_at TEXT
        );
        INSERT INTO api_tokens_new
            (id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at)
          SELECT id, user_id, name, token_hash, scope, created_at, expires_at, last_used_at
          FROM api_tokens ORDER BY rowid;
        DROP TABLE api_tokens;
        ALTER TABLE api_tokens_new RENAME TO api_tokens;
        CREATE INDEX idx_api_tokens_user ON api_tokens(user_id);
        PRAGMA user_version = 10;
      `);
    });
  }

  // Migration v11: earlier versions of the texts of entries
  if (getSchemaVersion(db) < 11) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE entry_versions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          token_name TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          url TEXT,
          owner_only INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX idx_entry_versions_entry ON entry_versions(entry_id, id);
        CREATE INDEX idx_entry_versions_user ON entry_versions(user_id);
        PRAGMA user_version = 11;
      `);
    });
  }

  // Migration v12: files attached to cards and links
  if (getSchemaVersion(db) < 12) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE attachments (
          id TEXT PRIMARY KEY,
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          -- Name in uploads/files/. Copies of an entry share the file.
          file TEXT NOT NULL,
          name TEXT NOT NULL,
          size INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          -- Removed files can be put back for a while
          deleted_at TEXT
        );
        CREATE INDEX idx_attachments_entry ON attachments(entry_id);
        PRAGMA user_version = 12;
      `);
    });
  }

  // Migration v13: templates with entries. In a table of its own, since every page lists templates.
  if (getSchemaVersion(db) < 13) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE template_contents (
          template_id TEXT PRIMARY KEY REFERENCES templates(id) ON DELETE CASCADE,
          entry_count INTEGER NOT NULL,
          -- Columns with everything in them, see content.ts
          columns_json TEXT NOT NULL
        );
        PRAGMA user_version = 13;
      `);
    });
  }

  // Migration v14: votes for cards and links on shared boards
  if (getSchemaVersion(db) < 14) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE entry_votes (
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          PRIMARY KEY (entry_id, user_id)
        ) WITHOUT ROWID;
        CREATE INDEX idx_entry_votes_user ON entry_votes(user_id);
        PRAGMA user_version = 14;
      `);
    });
  }

  // Migration v15: the inbox, devices that get push messages about it, and who created an entry,
  // which decides about items for comments
  if (getSchemaVersion(db) < 15) {
    withTransaction(db, () => {
      db.exec(`
        -- Not a foreign key. IDs of deleted accounts are never used again.
        ALTER TABLE entries ADD COLUMN created_by INTEGER;
        UPDATE entries SET created_by = (
          SELECT a.user_id FROM activity a
          WHERE a.subject_id = entries.id AND a.kind = 'created' LIMIT 1);
        CREATE TABLE inbox_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          count INTEGER NOT NULL DEFAULT 1,
          -- The date a reminder is about, so that each date causes only one
          due_date TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          read_at TEXT
        );
        CREATE INDEX idx_inbox_items_user ON inbox_items(user_id, id);
        CREATE INDEX idx_inbox_items_entry ON inbox_items(entry_id);
        CREATE INDEX idx_inbox_items_actor ON inbox_items(actor_id);
        CREATE TABLE push_devices (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          -- Signing out ends the messages
          session_hash TEXT NOT NULL UNIQUE REFERENCES sessions(token_hash) ON DELETE CASCADE,
          endpoint TEXT NOT NULL UNIQUE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX idx_push_devices_user ON push_devices(user_id);
        PRAGMA user_version = 15;
      `);
    });
  }

  // Migration v16: rules for votes on each board, and several votes of one person for an entry.
  // Votes were possible on all shared boards so far, so they stay turned on there.
  if (getSchemaVersion(db) < 16) {
    withTransaction(db, () => {
      db.exec(`
        ALTER TABLE entry_votes ADD COLUMN count INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE entries ADD COLUMN votes_on INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE entries ADD COLUMN vote_limit INTEGER;
        ALTER TABLE entries ADD COLUMN votes_stack INTEGER NOT NULL DEFAULT 0;
        WITH RECURSIVE shared(id) AS (
          SELECT board_id FROM board_members
          UNION
          SELECT e.id FROM shared s
          JOIN columns c ON c.board_id = s.id
          JOIN entries e ON e.column_id = c.id
          WHERE e.type IN ('board', 'collection')
        )
        UPDATE entries SET votes_on = 1 WHERE id IN (SELECT id FROM shared);
        PRAGMA user_version = 16;
      `);
    });
  }

  // Migration v17: Home can be a collection. SQLite cannot change the check for that, so the table
  // is created again, together with its indexes and triggers.
  if (getSchemaVersion(db) < 17) {
    // Has no effect inside a transaction, so it is set around it.
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      withTransaction(db, () => {
        const dependents = db
          .prepare(
            `SELECT sql FROM sqlite_master
             WHERE tbl_name = 'entries' AND type IN ('index', 'trigger') AND sql IS NOT NULL`,
          )
          .all() as Array<{ sql: string }>;
        const columns = `id, column_id, type, title, description, position, url, preview_image,
          site_name, embed_url, due_date, archived_at, revision, created_at, updated_at, created_by,
          votes_on, vote_limit, votes_stack`;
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
            due_date TEXT,
            archived_at TEXT,
            revision INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            -- Not a foreign key. IDs of deleted accounts are never used again.
            created_by INTEGER,
            votes_on INTEGER NOT NULL DEFAULT 0,
            vote_limit INTEGER,
            votes_stack INTEGER NOT NULL DEFAULT 0,
            -- Only a user's Home has no column around it
            CHECK (column_id IS NOT NULL OR type IN ('board', 'collection'))
          );
          INSERT INTO entries_new (${columns}) SELECT ${columns} FROM entries ORDER BY rowid;
          DROP TABLE entries;
          ALTER TABLE entries_new RENAME TO entries;
        `);
        for (const { sql } of dependents) db.exec(sql);
        db.exec('PRAGMA user_version = 17;');
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Migration v18: links that show a board to everyone who has them
  if (getSchemaVersion(db) < 18) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE public_links (
          board_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
          -- Not only a hash, so that the owner can copy the link again
          token TEXT NOT NULL UNIQUE,
          expires_at TEXT,
          -- Whether visitors can vote on boards where voting is turned on
          votes_on INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        -- Votes of people without an account. The ID is the hash of a random value in their cookie.
        CREATE TABLE visitor_votes (
          entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
          visitor_id TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (entry_id, visitor_id)
        );
        CREATE INDEX idx_visitor_votes_visitor ON visitor_votes(visitor_id);
        PRAGMA user_version = 18;
      `);
    });
  }

  // Migration v19: finds the boards inside a board without reading all of its cards. The sidebar
  // walks through every board that way (VISIBLE_BOARDS), several times for each page.
  if (getSchemaVersion(db) < 19) {
    withTransaction(db, () => {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_entries_containers ON entries(column_id)
          WHERE type IN ('board', 'collection');
        PRAGMA user_version = 19;
      `);
    });
  }

  // Migration v20: images that are stored as WebP without metadata. A job converts the others.
  if (getSchemaVersion(db) < 20) {
    withTransaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS converted_uploads (
          filename TEXT PRIMARY KEY REFERENCES uploads(filename) ON DELETE CASCADE
        );
        PRAGMA user_version = 20;
      `);
    });
  }

  // Migration v21: an admin who always stays one, and a search index without the words of deleted
  // entries, which FTS5 only marks as deleted.
  if (getSchemaVersion(db) < 21) {
    withTransaction(db, () => {
      db.exec(`
        ALTER TABLE users ADD COLUMN is_first_admin INTEGER NOT NULL DEFAULT 0;
        UPDATE users SET is_first_admin = 1 WHERE id = (
          SELECT id FROM users WHERE role = 'admin' ORDER BY disabled_at IS NOT NULL, id LIMIT 1);
        -- Another admin may have created one, which is not possible anymore
        DELETE FROM account_links
          WHERE user_id IN (SELECT id FROM users WHERE is_first_admin = 1);
        INSERT INTO entries_fts (entries_fts) VALUES ('rebuild');
        PRAGMA user_version = 21;
      `);
    });
    try {
      // Removes what earlier versions have left in the file
      compactDatabase(db);
    } catch (err) {
      console.error('[matryo] Could not remove deleted data from the database file:', err);
    }
  }

  // Migration v22: 2.16.0 used the option `secure-delete` of FTS5. It is slow, and can damage the
  // index in SQLite 3.54 and earlier. `cleanSearchIndex` does its work now. Entries also leave the
  // index before their comments are deleted, since each of those would update it.
  if (getSchemaVersion(db) < 22) {
    withTransaction(db, () => {
      const isOn = db
        .prepare(`SELECT 1 AS hit FROM entries_fts_config WHERE k = 'secure-delete' AND v != 0`)
        .get();
      if (isOn) {
        db.exec(`
          INSERT INTO entries_fts (entries_fts, rank) VALUES ('secure-delete', 0);
          INSERT INTO entries_fts (entries_fts) VALUES ('rebuild');`);
      }
      db.exec(`
        DROP TRIGGER entries_fts_ad;
        CREATE TRIGGER entries_fts_bd BEFORE DELETE ON entries BEGIN
          DELETE FROM entries_fts
            WHERE rowid = (SELECT docid FROM entry_search_docs WHERE entry_id = old.id);
          DELETE FROM entry_search_docs WHERE entry_id = old.id;
        END;
        PRAGMA user_version = 22;
      `);
    });
  }

  // Migration v23: entries that are done, and columns that mark what arrives in them as done.
  // Nothing is marked here, since the name of a column does not tell what it is used for.
  if (getSchemaVersion(db) < 23) {
    withTransaction(db, () => {
      db.exec(`
        ALTER TABLE entries ADD COLUMN done_at TEXT;
        ALTER TABLE columns ADD COLUMN marks_done INTEGER NOT NULL DEFAULT 0;
        PRAGMA user_version = 23;
      `);
    });
  }

  withTransaction(db, () => {
    const hasUser = db.prepare('SELECT 1 AS hit FROM users LIMIT 1').get();
    const envUser = process.env.MATRYO_USERNAME?.trim();
    const envPassword = process.env.MATRYO_PASSWORD;
    if (!hasUser && envUser && envPassword && envPassword.length >= 8) {
      insertUser(db, {
        username: envUser,
        passwordHash: hashPasswordSync(envPassword),
        role: 'admin',
      });
    }

    // Prune expired sessions and links on startup
    db.prepare(`DELETE FROM sessions WHERE datetime(expires_at) <= datetime('now')`).run();
    db.prepare(`DELETE FROM account_links WHERE expires_at <= datetime('now')`).run();
  });
}

export function getDb(): DatabaseSync {
  if (!singleton) {
    const dbPath = process.env.DATABASE_PATH?.trim() || './data/matryo.db';
    singleton = openDatabase(dbPath);
  }
  return singleton;
}
