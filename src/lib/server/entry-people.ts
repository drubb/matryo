import type { DatabaseSync } from 'node:sqlite';
import { canAccess, SUBTREE } from './access.js';

/** Tables that connect people with entries they can see. */
type Table = 'entry_assignees' | 'entry_votes';

interface UserRow {
  id: number;
  root_board_id: string;
}

const canSee = (db: DatabaseSync, user: UserRow, entryId: string) =>
  canAccess(db, { id: user.id, rootBoardId: user.root_board_id }, entryId, 'viewer');

/** Puts back somebody from the trash if they still exist and can see the entry. */
export function restorePerson(
  db: DatabaseSync,
  table: Table,
  entryId: string,
  userId: number,
): void {
  const user = db.prepare('SELECT id, root_board_id FROM users WHERE id = ?').get(userId) as
    UserRow | undefined;
  if (!user || !canSee(db, user, entryId)) return;
  db.prepare(`INSERT OR IGNORE INTO ${table} (entry_id, user_id) VALUES (?, ?)`).run(
    entryId,
    userId,
  );
}

/** Ends assignments and votes of people who can no longer see an entry or something inside it. */
export function removeStalePeople(db: DatabaseSync, entryId: string): void {
  for (const table of ['entry_assignees', 'entry_votes'] satisfies Table[]) {
    const rows = db
      .prepare(
        `${SUBTREE}
         SELECT p.entry_id, u.id, u.root_board_id
         FROM ${table} p JOIN users u ON u.id = p.user_id
         WHERE p.entry_id IN (SELECT id FROM subtree)`,
      )
      .all(entryId) as unknown as Array<UserRow & { entry_id: string }>;
    const remove = db.prepare(`DELETE FROM ${table} WHERE entry_id = ? AND user_id = ?`);
    for (const row of rows) if (!canSee(db, row, row.entry_id)) remove.run(row.entry_id, row.id);
  }
}
