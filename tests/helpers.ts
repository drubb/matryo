import type { DatabaseSync } from 'node:sqlite';
import type { Actor } from '../src/lib/server/access.js';
import { openDatabase } from '../src/lib/server/db.js';
import { insertUser } from '../src/lib/server/workspace.js';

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
