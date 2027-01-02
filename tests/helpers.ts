import type { DatabaseSync } from 'node:sqlite';
import type { Actor } from '../src/lib/server/access.js';
import { openDatabase } from '../src/lib/server/db.js';
import { insertUser } from '../src/lib/server/workspace.js';

/** Takes a new database back to schema v10, for tests of migrations. */
export const UNDO_SINCE_V11 = `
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
