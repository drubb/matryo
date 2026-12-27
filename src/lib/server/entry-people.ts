import type { DatabaseSync } from 'node:sqlite';
import { canAccess, SUBTREE } from './access.js';
import { notifyInbox } from './events.js';

/** Tables that connect people with entries they can see. */
type Table = 'entry_assignees' | 'entry_votes' | 'inbox_items';

interface UserRow {
  id: number;
  root_board_id: string;
}

const canSee = (db: DatabaseSync, user: UserRow, entryId: string) =>
  canAccess(db, { id: user.id, rootBoardId: user.root_board_id }, entryId, 'viewer');

/** Puts back somebody from the trash if they still exist and can see the entry. */
export function restorePerson(
  db: DatabaseSync,
  table: Exclude<Table, 'inbox_items'>,
  entryId: string,
  userId: number,
  /** Number of votes. */
  count = 1,
): void {
  const user = db.prepare('SELECT id, root_board_id FROM users WHERE id = ?').get(userId) as
    UserRow | undefined;
  if (!user || !canSee(db, user, entryId)) return;
  const sql =
    table === 'entry_votes'
      ? 'INSERT OR IGNORE INTO entry_votes (entry_id, user_id, count) VALUES (?, ?, ?)'
      : 'INSERT OR IGNORE INTO entry_assignees (entry_id, user_id) VALUES (?, ?)';
  db.prepare(sql).run(entryId, userId, ...(table === 'entry_votes' ? [count] : []));
}

/**
 * Ends assignments and votes of people who can no longer see an entry or something inside it, and
 * removes what their inbox says about it.
 */
export function removeStalePeople(db: DatabaseSync, entryId: string): void {
  for (const table of ['entry_assignees', 'entry_votes', 'inbox_items'] satisfies Table[]) {
    const rows = db
      .prepare(
        `${SUBTREE}
         SELECT p.entry_id, u.id, u.root_board_id
         FROM ${table} p JOIN users u ON u.id = p.user_id
         WHERE p.entry_id IN (SELECT id FROM subtree)`,
      )
      .all(entryId) as unknown as Array<UserRow & { entry_id: string }>;
    const remove = db.prepare(`DELETE FROM ${table} WHERE entry_id = ? AND user_id = ?`);
    for (const row of rows) {
      if (canSee(db, row, row.entry_id)) continue;
      remove.run(row.entry_id, row.id);
      if (table === 'inbox_items') notifyInbox([row.id]);
    }
  }
}
