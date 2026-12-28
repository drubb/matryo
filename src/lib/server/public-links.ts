import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PublicBoardItem, PublicLink, PublicLinkState } from '#lib/types.js';
import {
  ANCESTORS,
  canAccess,
  ownBoardsParams,
  PUBLIC_LINK_WORKS,
  ROOT_BOARD_ID,
  toApiId,
  VISIBLE_BOARDS,
  type Actor,
} from './access.js';
import { locationOf } from './board-path.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { requireBoard } from './members.js';

const pathOf = (token: string) => `/public/${token}`;

/** Only owners see and change public links, since everyone who knows one can use it. */
function requireOwnBoard(db: DatabaseSync, actor: Actor, apiBoardId: string): string {
  const boardId = requireBoard(db, actor, apiBoardId);
  if (!canAccess(db, actor, boardId, 'owner')) {
    throw new DomainError(403, m.only_the_owner_can_share_this_board());
  }
  return boardId;
}

function readLink(db: DatabaseSync, boardId: string): PublicLink | null {
  const row = db
    .prepare(
      `SELECT p.token, p.expires_at, p.votes_on, NOT ${PUBLIC_LINK_WORKS} AS is_expired
       FROM public_links p WHERE p.board_id = ?`,
    )
    .get(boardId) as
    { token: string; expires_at: string | null; votes_on: number; is_expired: number } | undefined;
  if (!row) return null;
  return {
    path: pathOf(row.token),
    expiresAt: row.expires_at,
    isExpired: Boolean(row.is_expired),
    allowVotes: Boolean(row.votes_on),
  };
}

export function getPublicLink(db: DatabaseSync, actor: Actor, apiBoardId: string): PublicLinkState {
  const boardId = requireOwnBoard(db, actor, apiBoardId);
  const outer = db
    .prepare(
      `${ANCESTORS}
       SELECT b.title FROM ancestors a
       JOIN public_links p ON p.board_id = a.id
       JOIN entries b ON b.id = a.id
       WHERE a.id != ? AND ${PUBLIC_LINK_WORKS} LIMIT 1`,
    )
    .get(boardId, boardId) as { title: string } | undefined;
  return { link: readLink(db, boardId), via: outer?.title ?? null };
}

/** Creates the public link of a board, or changes its settings. Its address stays the same then. */
export function setPublicLink(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  input: { expiresAt: string | null; allowVotes: boolean },
): PublicLink {
  return withTransaction(db, () => {
    const boardId = requireOwnBoard(db, actor, apiBoardId);
    if (toApiId(actor, boardId) === ROOT_BOARD_ID) {
      throw new DomainError(400, m.home_cannot_be_shared_share_a_board());
    }
    db.prepare(
      `INSERT INTO public_links (board_id, token, expires_at, votes_on)
       VALUES (?, ?, datetime(?), ?)
       ON CONFLICT (board_id) DO UPDATE
       SET expires_at = excluded.expires_at, votes_on = excluded.votes_on`,
    ).run(
      boardId,
      crypto.randomBytes(24).toString('base64url'),
      input.expiresAt,
      Number(input.allowVotes),
    );
    notifyEntry(db, boardId, { inside: true });
    return readLink(db, boardId)!;
  });
}

/** Ends a public link for good. A new one gets another address. */
export function revokePublicLink(db: DatabaseSync, actor: Actor, apiBoardId: string): void {
  withTransaction(db, () => {
    const boardId = requireOwnBoard(db, actor, apiBoardId);
    const res = db.prepare('DELETE FROM public_links WHERE board_id = ?').run(boardId);
    if (Number(res.changes) > 0) notifyEntry(db, boardId, { inside: true });
  });
}

/** Lists the user's boards that have a public link of their own, as long as it works. */
export function listPublicBoards(db: DatabaseSync, actor: Actor): PublicBoardItem[] {
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.id, e.type, e.title, p.token, p.expires_at, c.board_id, c.title AS column_title
       FROM public_links p
       JOIN entries e ON e.id = p.board_id
       JOIN columns c ON c.id = e.column_id
       WHERE e.id IN (SELECT id FROM visible_boards) AND ${PUBLIC_LINK_WORKS}
       ORDER BY e.title COLLATE NOCASE ASC`,
    )
    .all(...ownBoardsParams(actor)) as Array<{
    id: string;
    type: 'board' | 'collection';
    title: string;
    token: string;
    expires_at: string | null;
    board_id: string;
    column_title: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    location: locationOf(db, actor, r.board_id, r.column_title),
    path: pathOf(r.token),
    expiresAt: r.expires_at,
  }));
}
