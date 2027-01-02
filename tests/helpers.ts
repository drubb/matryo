import type { DatabaseSync } from 'node:sqlite';
import type { Actor } from '../src/lib/server/access.js';
import { openDatabase } from '../src/lib/server/db.js';
import { insertUser } from '../src/lib/server/workspace.js';

/** Takes a new database back to schema v22, for tests of migrations. */
export const UNDO_V23 = `
  ALTER TABLE entries DROP COLUMN done_at; ALTER TABLE columns DROP COLUMN marks_done;
  PRAGMA user_version = 22;`;

/** Takes a new database back to schema v21. */
export const UNDO_V22 = `
  ${UNDO_V23}
  DROP TRIGGER entries_fts_bd;
  CREATE TRIGGER entries_fts_ad AFTER DELETE ON entries BEGIN
    DELETE FROM entries_fts
      WHERE rowid = (SELECT docid FROM entry_search_docs WHERE entry_id = old.id);
    DELETE FROM entry_search_docs WHERE entry_id = old.id;
  END;
  PRAGMA user_version = 21;`;

/** Takes a new database back to schema v10. */
export const UNDO_SINCE_V11 = `
  ${UNDO_V22}
  ALTER TABLE users DROP COLUMN is_first_admin;
  DROP TABLE public_links; DROP TABLE visitor_votes;
  ALTER TABLE entries DROP COLUMN votes_on; ALTER TABLE entries DROP COLUMN vote_limit;
  ALTER TABLE entries DROP COLUMN votes_stack;
  DROP TABLE push_devices; DROP TABLE inbox_items; ALTER TABLE entries DROP COLUMN created_by;
  DROP TABLE entry_votes; DROP TABLE template_contents; DROP TABLE attachments;
  DROP TABLE entry_versions;`;

/** Adds an account without a usable password, which saves the slow hashing. */
export function addUser(
  db: DatabaseSync,
  username: string,
  role: 'admin' | 'user' = 'user',
): Actor {
  const id = insertUser(db, { username, passwordHash: 'unusable', role });
  return actorOf(db, id);
}

export function actorOf(db: DatabaseSync, id = 1): Actor {
  const row = db.prepare('SELECT root_board_id FROM users WHERE id = ?').get(id) as {
    root_board_id: string;
  };
  return { id, rootBoardId: row.root_board_id };
}

export function openTestDb(path = ':memory:'): { db: DatabaseSync; me: Actor } {
  const db = openDatabase(path);
  return { db, me: addUser(db, 'me', 'admin') };
}
