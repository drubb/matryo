import type { DatabaseSync } from 'node:sqlite';
import { personName } from '#lib/people.js';
import { canAccess, SUBTREE } from './access.js';
import { DomainError } from './errors.js';

interface AssignableUser {
  id: number;
  username: string;
  display_name: string;
  root_board_id: string;
  disabled_at: string | null;
}

const USER_SELECT = 'SELECT id, username, display_name, root_board_id, disabled_at FROM users';

const canSee = (db: DatabaseSync, user: AssignableUser, entryId: string) =>
  canAccess(db, { id: user.id, rootBoardId: user.root_board_id }, entryId, 'viewer');

/**
 * Replaces the people assigned to an entry. Must run inside a transaction. Returns null if nothing
 * changed, or else the names of the people who were added.
 */
export function setEntryAssignees(
  db: DatabaseSync,
  entryId: string,
  userIds: number[],
): string[] | null {
  const current = new Set(
    (
      db.prepare('SELECT user_id FROM entry_assignees WHERE entry_id = ?').all(entryId) as Array<{
        user_id: number;
      }>
    ).map((r) => r.user_id),
  );
  const next = new Set(userIds);
  const added = [...next].filter((id) => !current.has(id));
  const removed = [...current].filter((id) => !next.has(id));
  if (added.length + removed.length === 0) return null;

  const find = db.prepare(`${USER_SELECT} WHERE id = ? AND disabled_at IS NULL`);
  const insert = db.prepare('INSERT INTO entry_assignees (entry_id, user_id) VALUES (?, ?)');
  const names = added.map((id) => {
    const user = find.get(id) as AssignableUser | undefined;
    // One answer for both cases, so IDs of other accounts cannot be tried out.
    if (!user || !canSee(db, user, entryId)) {
      throw new DomainError(400, 'Only people with access to this board can be assigned');
    }
    insert.run(entryId, id);
    return personName({ username: user.username, displayName: user.display_name });
  });
  const remove = db.prepare('DELETE FROM entry_assignees WHERE entry_id = ? AND user_id = ?');
  for (const id of removed) remove.run(entryId, id);
  return names;
}

/** Puts back an assignment from the trash if the person still exists and can see the entry. */
export function restoreAssignee(db: DatabaseSync, entryId: string, userId: number): void {
  const user = db.prepare(`${USER_SELECT} WHERE id = ?`).get(userId) as AssignableUser | undefined;
  if (!user || !canSee(db, user, entryId)) return;
  db.prepare('INSERT OR IGNORE INTO entry_assignees (entry_id, user_id) VALUES (?, ?)').run(
    entryId,
    userId,
  );
}

/** Ends assignments of people who can no longer see an entry or something inside it. */
export function removeStaleAssignees(db: DatabaseSync, entryId: string): void {
  const rows = db
    .prepare(
      `${SUBTREE}
       SELECT a.entry_id, u.id, u.root_board_id
       FROM entry_assignees a JOIN users u ON u.id = a.user_id
       WHERE a.entry_id IN (SELECT id FROM subtree)`,
    )
    .all(entryId) as unknown as Array<AssignableUser & { entry_id: string }>;
  const remove = db.prepare('DELETE FROM entry_assignees WHERE entry_id = ? AND user_id = ?');
  for (const row of rows) if (!canSee(db, row, row.entry_id)) remove.run(row.entry_id, row.id);
}
