import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import { personName } from '#lib/people.js';
import { canAccess, type Actor } from './access.js';
import { DomainError } from './errors.js';
import { addInboxItem, withdrawAssignment } from './inbox.js';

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
  actor: Actor,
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
      throw new DomainError(400, m.only_people_with_access_to_this_board());
    }
    insert.run(entryId, id);
    addInboxItem(db, { userId: id, actorId: actor.id, kind: 'assigned', entryId });
    return personName({ username: user.username, displayName: user.display_name });
  });
  const remove = db.prepare('DELETE FROM entry_assignees WHERE entry_id = ? AND user_id = ?');
  for (const id of removed) {
    remove.run(entryId, id);
    withdrawAssignment(db, id, entryId);
  }
  return names;
}
