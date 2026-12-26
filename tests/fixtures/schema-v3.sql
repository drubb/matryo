-- Schema of Matryo 1.4.1 (version 3), to test the migration
CREATE TABLE users (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

CREATE TABLE columns (
      id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    , is_favorite INTEGER NOT NULL DEFAULT 0);

CREATE TABLE templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      columns_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

CREATE TABLE app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

CREATE TABLE "entries" (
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
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')), is_favorite INTEGER NOT NULL DEFAULT 0, due_date TEXT, archived_at TEXT, revision INTEGER NOT NULL DEFAULT 1,
            CHECK (
              (id = 'root' AND type = 'board' AND column_id IS NULL) OR
              (id != 'root' AND column_id IS NOT NULL)
            )
          );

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

CREATE INDEX idx_columns_board_pos ON columns(board_id, position);

CREATE INDEX idx_entries_column_pos ON entries(column_id, position);

CREATE INDEX idx_entry_labels_label ON entry_labels(label_id);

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

PRAGMA user_version = 3;
