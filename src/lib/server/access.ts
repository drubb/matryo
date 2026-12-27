import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import type { BoardAccess } from '#lib/types.js';
import { DomainError } from './errors.js';

/** The signed-in user on whose behalf boards are read or changed. */
export interface Actor {
  id: number;
  /** ID of the user's own Home board. Clients know it as `root`. */
  rootBoardId: string;
  /** Name of the API token, if the request was made with one. */
  tokenName?: string;
}

export type AccessLevel = BoardAccess;

const LEVELS: AccessLevel[] = ['viewer', 'editor', 'owner'];
const RANK: Record<AccessLevel, number> = { viewer: 1, editor: 2, owner: 3 };

/** Clients address their own Home board as `root`, whatever its real ID is. */
export const ROOT_BOARD_ID = 'root';

export function toDbId(actor: Actor, id: string): string {
  return id === ROOT_BOARD_ID ? actor.rootBoardId : id;
}

export function toApiId(actor: Actor, id: string): string {
  return id === actor.rootBoardId ? ROOT_BOARD_ID : id;
}

/** Walks from an entry up to the Home board that contains it. */
export const ANCESTORS = `WITH RECURSIVE ancestors(id, column_id) AS (
  SELECT id, column_id FROM entries WHERE id = ?
  UNION
  SELECT e.id, e.column_id
  FROM ancestors a
  JOIN columns c ON c.id = a.column_id
  JOIN entries e ON e.id = c.board_id
)`;

/** An entry and everything inside it. */
export const SUBTREE = `WITH RECURSIVE subtree(id) AS (
  SELECT ?
  UNION
  SELECT e.id FROM subtree s
  JOIN columns c ON c.board_id = s.id
  JOIN entries e ON e.column_id = c.id
)`;

/**
 * Everything below a user's Home belongs to them. A board membership applies to the board and
 * everything inside it, and the highest role on the way up counts.
 */
function accessRank(db: DatabaseSync, actor: Actor, entryId: string): number {
  const row = db
    .prepare(
      `${ANCESTORS}
       SELECT MAX(CASE
         WHEN a.id = ? THEN ${RANK.owner}
         WHEN m.role = 'editor' THEN ${RANK.editor}
         WHEN m.role = 'viewer' THEN ${RANK.viewer}
         ELSE 0 END) AS rank
       FROM ancestors a
       LEFT JOIN board_members m ON m.board_id = a.id AND m.user_id = ?`,
    )
    .get(entryId, actor.rootBoardId, actor.id) as { rank: number | null };
  return Number(row.rank ?? 0);
}

/** Returns the user's highest access to an entry, or null if they cannot see it. */
export function accessTo(db: DatabaseSync, actor: Actor, entryId: string): AccessLevel | null {
  return LEVELS[accessRank(db, actor, entryId) - 1] ?? null;
}

export function canAccess(
  db: DatabaseSync,
  actor: Actor,
  entryId: string,
  level: AccessLevel,
): boolean {
  return accessRank(db, actor, entryId) >= RANK[level];
}

/**
 * Checks access to an entry or board and returns its database ID. Entries the user cannot see
 * look exactly like entries that do not exist.
 */
export function requireEntry(
  db: DatabaseSync,
  actor: Actor,
  apiId: string,
  level: AccessLevel,
  notFound = m.entry_not_found(),
): string {
  const id = toDbId(actor, apiId);
  const rank = accessRank(db, actor, id);
  if (rank === 0) throw new DomainError(404, notFound);
  if (rank < RANK[level]) throw new DomainError(403, m.you_can_only_view_this_board());
  return id;
}

/** Checks access to the board around a column and returns that board's database ID. */
export function requireColumn(
  db: DatabaseSync,
  actor: Actor,
  columnId: string,
  level: AccessLevel,
  notFound = m.column_not_found(),
): string {
  const row = db.prepare('SELECT board_id FROM columns WHERE id = ?').get(columnId) as
    { board_id: string } | undefined;
  if (!row) throw new DomainError(404, notFound);
  return requireEntry(db, actor, row.board_id, level, notFound);
}

/**
 * True if the user can move, archive, and delete an entry. That changes the board around it, so
 * people who can only see a shared board from the inside cannot take it away from its owner.
 */
export function canManage(db: DatabaseSync, actor: Actor, entryId: string): boolean {
  const parent = db
    .prepare('SELECT c.board_id FROM entries e JOIN columns c ON c.id = e.column_id WHERE e.id = ?')
    .get(entryId) as { board_id: string } | undefined;
  return parent !== undefined && canAccess(db, actor, parent.board_id, 'editor');
}

export function requireManage(db: DatabaseSync, actor: Actor, entryId: string): void {
  if (!canManage(db, actor, entryId)) {
    throw new DomainError(403, m.only_its_owner_can_move_archive_duplicate());
  }
}

/** Lists the IDs of everyone who can see an entry, which always includes its owner. */
export function audienceOf(db: DatabaseSync, entryId: string): number[] {
  const rows = db
    .prepare(
      `${ANCESTORS}
       SELECT user_id AS id FROM board_members WHERE board_id IN (SELECT id FROM ancestors)
       UNION
       SELECT id FROM users WHERE root_board_id IN (SELECT id FROM ancestors)`,
    )
    .all(entryId) as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

/** Returns the user whose Home contains the entry. */
export function ownerOf(db: DatabaseSync, entryId: string): Actor | null {
  const row = db
    .prepare(
      `${ANCESTORS} SELECT u.id, u.root_board_id FROM ancestors a JOIN users u ON u.root_board_id = a.id`,
    )
    .get(entryId) as { id: number; root_board_id: string } | undefined;
  return row ? { id: row.id, rootBoardId: row.root_board_id } : null;
}

export function ownerIdOf(db: DatabaseSync, entryId: string): number | null {
  return ownerOf(db, entryId)?.id ?? null;
}

/**
 * Common table expression `visible_boards(id)` with every board and collection a user can see.
 * Bind `visibleBoardsParams(actor)` first.
 */
export const VISIBLE_BOARDS = `WITH RECURSIVE visible_boards(id) AS (
  SELECT ?
  UNION
  SELECT board_id FROM board_members WHERE user_id = ?
  UNION
  SELECT e.id
  FROM visible_boards b
  JOIN columns c ON c.board_id = b.id
  JOIN entries e ON e.column_id = c.id
  WHERE e.type IN ('board', 'collection')
)`;

/** Condition for `entries e LEFT JOIN columns c`, for use with `VISIBLE_BOARDS`. */
export const VISIBLE_ENTRY = `(e.id IN (SELECT id FROM visible_boards)
  OR c.board_id IN (SELECT id FROM visible_boards))`;

export function visibleBoardsParams(actor: Actor): [string, number] {
  return [actor.rootBoardId, actor.id];
}

/** Limits `VISIBLE_BOARDS` to the user's own boards. No account has the ID 0. */
export function ownBoardsParams(actor: Actor): [string, number] {
  return [actor.rootBoardId, 0];
}

/** Boards at which a user's view of the tree starts: their Home and boards shared with them. */
export function entryPointIds(db: DatabaseSync, actor: Actor): Set<string> {
  const rows = db
    .prepare('SELECT board_id FROM board_members WHERE user_id = ?')
    .all(actor.id) as Array<{ board_id: string }>;
  return new Set([actor.rootBoardId, ...rows.map((r) => r.board_id)]);
}
