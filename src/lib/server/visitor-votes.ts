import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Cookies } from '@sveltejs/kit';
import { canAccess, requirePublicEntry, type Actor } from './access.js';
import { shouldUseSecureCookie } from './auth.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { createRateLimit } from './rate-limit.js';
import { ballotOf, changeVotes, countUsedVotes, saveVotes, type Ballot } from './votes.js';

/**
 * Votes of people who have a public link. A random ID in a cookie tells them apart, so somebody with
 * a second browser can vote twice. The limits only keep scripts from filling the database, and are
 * high enough for many people behind one address.
 */
const COOKIE_NAME = 'matryo_visitor';
const COOKIE_RE = /^[\w-]{32}$/;
const COOKIE_MAX_AGE = 365 * 24 * 60 * 60;
export const MAX_VISITORS_PER_BOARD = 5000;

const changesPerAddress = createRateLimit(300, 60 * 1000);
const newVisitorsPerAddress = createRateLimit(200, 60 * 60 * 1000);

/** Who looks at a public board. People with access to the board vote with their account. */
export interface PublicVoter {
  actor?: Actor | null;
  /** Hash of the ID in the cookie. The database never has the ID itself. */
  visitorId?: string | null;
}

const hashVisitor = (id: string) => crypto.createHash('sha256').update(id).digest('hex');

export function readPublicVoter(cookies: Cookies, locals: App.Locals): PublicVoter {
  const id = cookies.get(COOKIE_NAME);
  return {
    // API tokens have scopes, which do not cover this
    actor: locals.sessionTokenHash ? locals.user : null,
    visitorId: id && COOKIE_RE.test(id) ? hashVisitor(id) : null,
  };
}

export function setVisitorCookie(cookies: Cookies, id: string): void {
  cookies.set(COOKIE_NAME, id, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(),
    maxAge: COOKIE_MAX_AGE,
  });
}

function findBallot(db: DatabaseSync, voter: PublicVoter, entryId: string): Ballot | null {
  if (voter.actor && canAccess(db, voter.actor, entryId, 'viewer')) return ballotOf(voter.actor);
  return voter.visitorId
    ? { table: 'visitor_votes', column: 'visitor_id', id: voter.visitorId }
    : null;
}

/**
 * Moves the votes from the cookie to the account of a signed-in person, on all boards they have
 * access to. Otherwise, they could vote once more with the account. Runs before every page, since a
 * board can also be shared with them after they have signed in.
 */
export function adoptVisitorVotes(db: DatabaseSync, { actor, visitorId }: PublicVoter): void {
  if (!actor || !visitorId) return;
  const rows = db
    .prepare(
      `SELECT v.entry_id, v.count, c.board_id, b.vote_limit, b.votes_stack,
         e.archived_at IS NOT NULL AS is_archived,
         COALESCE((SELECT own.count FROM entry_votes own
           WHERE own.entry_id = v.entry_id AND own.user_id = ?), 0) AS own
       FROM visitor_votes v
       JOIN entries e ON e.id = v.entry_id
       JOIN columns c ON c.id = e.column_id
       JOIN entries b ON b.id = c.board_id
       WHERE v.visitor_id = ?
       ORDER BY v.count DESC, c.position, e.position`,
    )
    .all(actor.id, visitorId) as Array<{
    entry_id: string;
    count: number;
    board_id: string;
    vote_limit: number | null;
    votes_stack: number;
    is_archived: number;
    own: number;
  }>;
  const visible = rows.filter((row) => canAccess(db, actor, row.entry_id, 'viewer'));
  if (visible.length === 0) return;

  const account = ballotOf(actor);
  const cookie: Ballot = { table: 'visitor_votes', column: 'visitor_id', id: visitorId };
  withTransaction(db, () => {
    for (const row of visible) {
      // Votes for the same entry are not added up, and nobody gets more than the board allows.
      let count = Math.min(row.count, row.votes_stack ? row.count : 1);
      if (row.vote_limit !== null && !row.is_archived) {
        const left = row.vote_limit - countUsedVotes(db, account, row.board_id);
        count = Math.min(count, row.own + left);
      }
      saveVotes(db, cookie, row.entry_id, 0);
      if (count > row.own) saveVotes(db, account, row.entry_id, count);
      notifyEntry(db, row.entry_id, { details: true, sidebar: false });
    }
  });
}

export function linkAllowsVotes(db: DatabaseSync, token: string): boolean {
  const row = db.prepare('SELECT votes_on FROM public_links WHERE token = ?').get(token);
  return Boolean(row?.votes_on);
}

export interface PublicVotes {
  voteCount: number;
  myVotes: number;
}

/** Reads the votes for the entries directly on a board. Entries without any are missing. */
export function readPublicVotes(
  db: DatabaseSync,
  boardId: string,
  voter: PublicVoter,
): Map<string, PublicVotes> {
  const ballot = findBallot(db, voter, boardId);
  const rows = db
    .prepare(
      `SELECT v.entry_id, SUM(v.count) AS total,
         SUM(CASE WHEN v.source = ?1 AND v.voter = ?2 THEN v.count ELSE 0 END) AS mine
       FROM (
         SELECT entry_id, 'entry_votes' AS source, user_id AS voter, count FROM entry_votes
         UNION ALL
         SELECT entry_id, 'visitor_votes', visitor_id, count FROM visitor_votes
       ) v
       JOIN entries e ON e.id = v.entry_id
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ?3
       GROUP BY v.entry_id`,
    )
    .all(ballot?.table ?? null, ballot?.id ?? null, boardId) as Array<{
    entry_id: string;
    total: number;
    mine: number;
  }>;
  return new Map(
    rows.map((r) => [r.entry_id, { voteCount: Number(r.total), myVotes: Number(r.mine) }]),
  );
}

/**
 * Sets how many votes an entry has from somebody with a public link. Returns the ID for the cookie
 * of people who vote for the first time.
 */
export function setPublicVotes(
  db: DatabaseSync,
  token: string,
  entryId: string,
  count: number,
  voter: PublicVoter,
  address: string,
): { newVisitor: string | null } {
  if (!changesPerAddress.take(address)) {
    throw new DomainError(429, m.too_many_votes_try_again_later());
  }
  // The page may have been opened before signing in
  adoptVisitorVotes(db, voter);
  return withTransaction(db, () => {
    requirePublicEntry(db, token, entryId);
    let ballot = findBallot(db, voter, entryId);
    let newVisitor: string | null = null;
    if (!ballot) {
      if (count === 0) return { newVisitor };
      if (!newVisitorsPerAddress.take(address)) {
        throw new DomainError(429, m.too_many_votes_try_again_later());
      }
      newVisitor = crypto.randomBytes(24).toString('base64url');
      ballot = { table: 'visitor_votes', column: 'visitor_id', id: hashVisitor(newVisitor) };
    }
    const { table, id } = ballot;
    changeVotes(db, ballot, entryId, count, (boardId) => {
      if (!linkAllowsVotes(db, token)) {
        throw new DomainError(403, m.voting_is_turned_off_on_this_board());
      }
      if (table === 'visitor_votes') checkVisitorCount(db, boardId, id);
    });
    return { newVisitor };
  });
}

function checkVisitorCount(db: DatabaseSync, boardId: string, visitorId: string): void {
  const { others } = db
    .prepare(
      `SELECT COUNT(DISTINCT v.visitor_id) AS others
       FROM visitor_votes v
       JOIN entries e ON e.id = v.entry_id
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ? AND v.visitor_id != ?`,
    )
    .get(boardId, visitorId) as { others: number };
  if (Number(others) >= MAX_VISITORS_PER_BOARD) {
    throw new DomainError(400, m.too_many_visitors_have_voted());
  }
}
