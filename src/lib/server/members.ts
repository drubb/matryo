import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import { personName } from '#lib/people.js';
import type { BoardMember, BoardMembers, MemberRole, Person } from '#lib/types.js';
import {
  ANCESTORS,
  canAccess,
  ownBoardsParams,
  ownerIdOf,
  requireEntry,
  ROOT_BOARD_ID,
  SUBTREE,
  toApiId,
  VISIBLE_BOARDS,
  type Actor,
} from './access.js';
import { removeStalePeople } from './entry-people.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { addInboxItem } from './inbox.js';

interface PersonRow {
  id: number;
  username: string;
  display_name: string;
}

const mapPerson = (row: PersonRow): Person => ({
  id: row.id,
  username: row.username,
  displayName: row.display_name,
});

/** Lists the active accounts a board can be shared with. */
export function listPeople(db: DatabaseSync, actor: Actor): Person[] {
  const rows = db
    .prepare(
      `SELECT id, username, display_name FROM users
       WHERE disabled_at IS NULL AND id != ? ORDER BY username_key ASC`,
    )
    .all(actor.id) as unknown as PersonRow[];
  return rows.map(mapPerson);
}

export function getPerson(db: DatabaseSync, id: number): Person {
  const row = db.prepare('SELECT id, username, display_name FROM users WHERE id = ?').get(id);
  return mapPerson(row as unknown as PersonRow);
}

export function requireBoard(db: DatabaseSync, actor: Actor, apiBoardId: string): string {
  const boardId = requireEntry(db, actor, apiBoardId, 'viewer', m.board_not_found());
  const isBoard = db
    .prepare(`SELECT 1 AS hit FROM entries WHERE id = ? AND type IN ('board', 'collection')`)
    .get(boardId);
  if (!isBoard) throw new DomainError(404, m.board_not_found());
  return boardId;
}

/** Everyone with access to a board can see who else has it. */
export function getBoardMembers(db: DatabaseSync, actor: Actor, apiBoardId: string): BoardMembers {
  const boardId = requireBoard(db, actor, apiBoardId);
  const rows = db
    .prepare(
      `${ANCESTORS}
       SELECT m.board_id, m.role, b.title, u.id, u.username, u.display_name
       FROM ancestors a
       JOIN board_members m ON m.board_id = a.id
       JOIN entries b ON b.id = a.id
       JOIN users u ON u.id = m.user_id
       ORDER BY u.username_key ASC, m.role = 'editor' DESC`,
    )
    .all(boardId) as unknown as Array<
    PersonRow & { board_id: string; role: MemberRole; title: string }
  >;

  // Access given on this board stays listed even if a board around it grants the same. Otherwise
  // it would remain unnoticed after access to the outer board is taken away.
  const members: BoardMember[] = [];
  const inheritedBy = new Set<number>();
  for (const row of rows) {
    const inherited = row.board_id !== boardId;
    if (inherited && inheritedBy.has(row.id)) continue;
    if (inherited) inheritedBy.add(row.id);
    members.push({
      person: mapPerson(row),
      role: row.role,
      inherited,
      via: inherited && canAccess(db, actor, row.board_id, 'viewer') ? row.title : null,
    });
  }
  return { owner: getPerson(db, ownerIdOf(db, boardId)!), members };
}

/** Shares a board with somebody or changes their role. */
export function setBoardMember(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  userId: number,
  role: MemberRole,
): void {
  withTransaction(db, () => {
    const boardId = requireBoard(db, actor, apiBoardId);
    if (!canAccess(db, actor, boardId, 'owner')) {
      throw new DomainError(403, m.only_the_owner_can_share_this_board());
    }
    if (toApiId(actor, boardId) === ROOT_BOARD_ID) {
      throw new DomainError(400, m.home_cannot_be_shared_share_a_board());
    }
    if (userId === actor.id) throw new DomainError(400, m.this_board_already_belongs_to_you());
    const { members } = getBoardMembers(db, actor, boardId);
    const own = members.filter((member) => member.person.id === userId);
    if (own.length === 0 && !listPeople(db, actor).some((p) => p.id === userId)) {
      throw new DomainError(404, m.account_not_found());
    }
    const outer = own.find((member) => member.inherited);
    if (outer && (outer.role === 'editor' || role === 'viewer')) {
      throw new DomainError(
        400,
        m.person_already_has_this_access({
          person: personName(outer.person),
          via: outer.via!,
        }),
      );
    }
    db.prepare(
      `INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, ?)
       ON CONFLICT (board_id, user_id) DO UPDATE SET role = excluded.role`,
    ).run(boardId, userId, role);
    if (!own.some((member) => member.role === role)) {
      const kind = own.length === 0 ? 'shared' : 'access';
      addInboxItem(db, { userId, actorId: actor.id, kind, entryId: boardId });
    }
    notifyEntry(db, boardId);
  });
}

/** Takes away access. Owners can do that for everyone, all others only for themselves. */
export function removeBoardMember(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  userId: number,
): void {
  withTransaction(db, () => {
    const boardId = requireBoard(db, actor, apiBoardId);
    if (userId !== actor.id && !canAccess(db, actor, boardId, 'owner')) {
      throw new DomainError(403, m.only_the_owner_can_remove_other_people());
    }
    notifyEntry(db, boardId);
    const res = db
      .prepare('DELETE FROM board_members WHERE board_id = ? AND user_id = ?')
      .run(boardId, userId);
    if (Number(res.changes) === 0) {
      throw new DomainError(404, m.this_access_was_not_given_on_this());
    }
    removeStalePeople(db, boardId);
  });
}

/** Counts the user's boards that are shared with someone. */
export function countSharedBoards(db: DatabaseSync, owner: Actor): number {
  const row = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT COUNT(DISTINCT board_id) AS n FROM board_members
       WHERE board_id IN (SELECT id FROM visible_boards)`,
    )
    .get(...ownBoardsParams(owner)) as { n: number };
  return Number(row.n);
}

/** Explains what a move to another owner means, for the user to confirm. */
export function describeTransfer(db: DatabaseSync, entryIds: string[], newOwnerId: number): string {
  const { title } = db.prepare('SELECT title FROM entries WHERE id = ?').get(entryIds[0]) as {
    title: string;
  };
  const share = db.prepare(
    `${SUBTREE} SELECT 1 AS hit FROM board_members
     WHERE board_id IN (SELECT id FROM subtree) LIMIT 1`,
  );
  const isShared = entryIds.some((id) => share.get(id));
  const publicLink = db.prepare(
    `${SUBTREE} SELECT 1 AS hit FROM public_links
     WHERE board_id IN (SELECT id FROM subtree) LIMIT 1`,
  );
  const isPublic = entryIds.some((id) => publicLink.get(id));
  const name = personName(getPerson(db, newOwnerId));
  return [
    entryIds.length === 1
      ? m.the_target_board_belongs_to_name_one({ name, title })
      : m.the_target_board_belongs_to_name_many({ name, count: entryIds.length }),
    m.labels_are_kept_where_name_has_one({ name }),
    ...(isShared ? [m.people_you_shared_it_with_lose_the()] : []),
    ...(isPublic ? [m.public_links_stop_working()] : []),
  ].join(' ');
}

/**
 * Adapts an entry and everything in it to a new owner, after it was moved to one of their boards.
 * Labels belong to a user, so they are replaced by labels of the same name. Old shares and public
 * links end, since the new owner did not agree to them. Must run inside a transaction.
 */
export function transferToOwner(db: DatabaseSync, entryId: string, newOwnerId: number): void {
  // The new owner gets the entry as it is now.
  db.prepare(
    `${SUBTREE} DELETE FROM entry_versions WHERE entry_id IN (SELECT id FROM subtree)`,
  ).run(entryId);
  db.prepare(`${SUBTREE} DELETE FROM board_members WHERE board_id IN (SELECT id FROM subtree)`).run(
    entryId,
  );
  db.prepare(`${SUBTREE} DELETE FROM public_links WHERE board_id IN (SELECT id FROM subtree)`).run(
    entryId,
  );
  db.prepare(
    `${SUBTREE} INSERT OR IGNORE INTO entry_labels (entry_id, label_id)
     SELECT el.entry_id, own.id
     FROM entry_labels el
     JOIN labels old ON old.id = el.label_id
     JOIN labels own ON own.name = old.name AND own.user_id = ?
     WHERE el.entry_id IN (SELECT id FROM subtree)`,
  ).run(entryId, newOwnerId);
  db.prepare(
    `${SUBTREE} DELETE FROM entry_labels
     WHERE entry_id IN (SELECT id FROM subtree)
       AND label_id NOT IN (SELECT id FROM labels WHERE user_id = ?)`,
  ).run(entryId, newOwnerId);
}
