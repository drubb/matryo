import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { uploadNamesIn } from './upload-refs.js';
import { usernameKey } from './workspace.js';

/**
 * Migration v4: several accounts. Everything that exists goes to the only account so far, which
 * becomes admin. Must run in a transaction with foreign keys turned off, since tables are rebuilt.
 */
export function migrateToV4(db: DatabaseSync): void {
  const user = db.prepare('SELECT id, username FROM users LIMIT 1').get() as
    { id: number; username: string } | undefined;
  const userId = user?.id ?? null;
  const rootId = crypto.randomUUID();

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
      -- Only a user's Home board has no column around it
      CHECK (column_id IS NOT NULL OR type = 'board')
    );

    CREATE TABLE users_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      username_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      disabled_at TEXT,
      root_board_id TEXT NOT NULL UNIQUE REFERENCES entries(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE labels_new (
      id TEXT PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL COLLATE NOCASE,
      color TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, name)
    );

    CREATE TABLE user_settings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    ) WITHOUT ROWID;

    CREATE TABLE api_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL
    );

    -- One-time links to create an account or to choose a new password
    CREATE TABLE account_links (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'user',
      note TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK ((kind = 'reset') = (user_id IS NOT NULL))
    );
    CREATE INDEX idx_account_links_user ON account_links(user_id);

    CREATE TABLE favorite_entries (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, entry_id)
    ) WITHOUT ROWID;
    CREATE INDEX idx_favorite_entries_entry ON favorite_entries(entry_id);
    CREATE TABLE favorite_columns (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      column_id TEXT NOT NULL REFERENCES columns(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, column_id)
    ) WITHOUT ROWID;
    CREATE INDEX idx_favorite_columns_column ON favorite_columns(column_id);

    CREATE TABLE board_members (
      board_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('viewer', 'editor')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (board_id, user_id)
    ) WITHOUT ROWID;
    CREATE INDEX idx_board_members_user ON board_members(user_id);

    CREATE TABLE uploads (
      filename TEXT PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_uploads_user ON uploads(user_id);
    CREATE TABLE entry_uploads (
      entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      filename TEXT NOT NULL REFERENCES uploads(filename) ON DELETE CASCADE,
      PRIMARY KEY (entry_id, filename)
    ) WITHOUT ROWID;
    CREATE INDEX idx_entry_uploads_filename ON entry_uploads(filename);
  `);

  // Home gets a real ID instead of 'root', since every user has one now.
  db.prepare(
    `INSERT INTO entries_new
       SELECT CASE id WHEN 'root' THEN ? ELSE id END, column_id, type, title, description, position,
         url, preview_image, site_name, embed_url, due_date, archived_at, revision,
         created_at, updated_at
       FROM entries`,
  ).run(rootId);
  db.prepare(`UPDATE columns SET board_id = ? WHERE board_id = 'root'`).run(rootId);
  db.prepare(`UPDATE entry_search_docs SET entry_id = ? WHERE entry_id = 'root'`).run(rootId);
  db.prepare(`UPDATE trash SET origin_board_id = ? WHERE origin_board_id = 'root'`).run(rootId);

  if (user) {
    db.prepare(
      `INSERT INTO users_new (id, username, username_key, password_hash, role, root_board_id, created_at)
       SELECT id, username, ?, password_hash, 'admin', ?, created_at FROM users WHERE id = ?`,
    ).run(usernameKey(user.username), rootId, user.id);
    db.prepare(
      `INSERT INTO favorite_entries (user_id, entry_id)
       SELECT ?, CASE id WHEN 'root' THEN ? ELSE id END FROM entries WHERE is_favorite = 1`,
    ).run(user.id, rootId);
    db.prepare(
      `INSERT INTO favorite_columns (user_id, column_id)
       SELECT ?, id FROM columns WHERE is_favorite = 1`,
    ).run(user.id);
    db.prepare(
      `INSERT INTO user_settings (user_id, key, value)
       SELECT ?, key, value FROM app_meta WHERE key IN ('font_size', 'card_layout')`,
    ).run(user.id);
    db.prepare(
      `INSERT INTO api_tokens (token_hash, user_id, created_at)
       SELECT value, ?, COALESCE(
         (SELECT value FROM app_meta WHERE key = 'api_token_created_at'), datetime('now'))
       FROM app_meta WHERE key = 'api_token_hash'`,
    ).run(user.id);
  }
  db.prepare('INSERT INTO labels_new SELECT id, ?, name, color, created_at FROM labels').run(
    userId,
  );

  db.exec(`
    DROP TABLE entries;
    ALTER TABLE entries_new RENAME TO entries;
    CREATE INDEX idx_entries_column_pos ON entries(column_id, position);
    ALTER TABLE columns DROP COLUMN is_favorite;
    DROP TABLE users;
    ALTER TABLE users_new RENAME TO users;
    DROP TABLE labels;
    ALTER TABLE labels_new RENAME TO labels;
    CREATE INDEX idx_sessions_user ON sessions(user_id);

    ALTER TABLE templates ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
    CREATE INDEX idx_templates_user ON templates(user_id);
    ALTER TABLE trash ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
    CREATE INDEX idx_trash_user ON trash(user_id);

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

    DELETE FROM app_meta WHERE key IN
      ('font_size', 'card_layout', 'api_token_hash', 'api_token_created_at', 'seeded_default_template');
  `);
  db.prepare('UPDATE templates SET user_id = ?').run(userId);
  db.prepare('UPDATE trash SET user_id = ?').run(userId);

  const addUpload = db.prepare('INSERT OR IGNORE INTO uploads (filename, user_id) VALUES (?, ?)');
  const addLink = db.prepare('INSERT INTO entry_uploads (entry_id, filename) VALUES (?, ?)');
  const entries = db
    .prepare(
      `SELECT id, description, preview_image FROM entries
       WHERE description LIKE '%/api/uploads/%' OR preview_image LIKE '%/api/uploads/%'`,
    )
    .all() as Array<{ id: string; description: string; preview_image: string | null }>;
  for (const entry of entries) {
    for (const name of uploadNamesIn(entry.description, entry.preview_image)) {
      addUpload.run(name, userId);
      addLink.run(entry.id, name);
    }
  }
  const trashed = db
    .prepare(`SELECT payload_json FROM trash WHERE payload_json LIKE '%/api/uploads/%'`)
    .all() as Array<{ payload_json: string }>;
  for (const item of trashed) {
    for (const name of uploadNamesIn(item.payload_json)) addUpload.run(name, userId);
  }

  const broken = db.prepare('PRAGMA foreign_key_check').all();
  if (broken.length > 0) {
    throw new Error(`Migration to schema v4 left ${broken.length} broken references`);
  }
}
