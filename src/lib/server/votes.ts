import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import type { BoardVoting, EntryType, EntryVoters, Voter } from '#lib/types.js';
import { requireEntry, type Actor } from './access.js';
import { logActivity } from './activity.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';

/** The columns of a board that hold its rules for votes. */
export interface VotingRow {
  votes_on: number;
  vote_limit: number | null;
  votes_stack: number;
}

export const toVoting = (row: VotingRow): BoardVoting => ({
  enabled: Boolean(row.votes_on),
  limit: row.vote_limit === null ? null : Number(row.vote_limit),
  stackable: Boolean(row.votes_stack),
});

/** Lists who voted for an entry. Everyone who can see the entry can see them. */
export function listVoters(db: DatabaseSync, actor: Actor, apiEntryId: string): EntryVoters {
  const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
  const visitors = db
    .prepare(
      `SELECT COUNT(*) AS people, COALESCE(SUM(count), 0) AS votes
       FROM visitor_votes WHERE entry_id = ?`,
    )
    .get(entryId) as { people: number; votes: number };
  return {
    voters: db
      .prepare(
        `SELECT u.id, u.username, u.display_name AS displayName, v.count
         FROM entry_votes v JOIN users u ON u.id = v.user_id
         WHERE v.entry_id = ? ORDER BY u.username_key`,
      )
      .all(entryId)
      .map((row) => ({ ...row }) as unknown as Voter),
    visitors: { people: Number(visitors.people), votes: Number(visitors.votes) },
  };
}

/** Whose votes these are: those of an account, or of a visitor who has a public link. */
export type Ballot =
  | { table: 'entry_votes'; column: 'user_id'; id: number }
  | { table: 'visitor_votes'; column: 'visitor_id'; id: string };

export const ballotOf = (actor: Actor): Ballot => ({
  table: 'entry_votes',
  column: 'user_id',
  id: actor.id,
});

/** Votes on archived entries do not count, so people get them back when something is finished. */
export function countUsedVotes(
  db: DatabaseSync,
  { table, column, id }: Ballot,
  boardId: string,
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(v.count), 0) AS n
       FROM ${table} v
       JOIN entries e ON e.id = v.entry_id
       JOIN columns c ON c.id = e.column_id
       WHERE v.${column} = ? AND c.board_id = ? AND e.archived_at IS NULL`,
    )
    .get(id, boardId) as { n: number };
  return Number(row.n);
}

/**
 * Changes the votes for an entry, for callers that have checked access to it. Taking votes back
 * always works, also after the rules of the board have changed. Must run inside a transaction.
 */
export function changeVotes(
  db: DatabaseSync,
  ballot: Ballot,
  entryId: string,
  count: number,
  /** Throws if there are more reasons against additional votes than the rules of the board. */
  checkMore: (boardId: string) => void = () => {},
): void {
  const { table, column } = ballot;
  const entry = db
    .prepare(
      `SELECT e.type, e.archived_at, c.board_id, b.votes_on, b.vote_limit, b.votes_stack,
         (SELECT v.count FROM ${table} v WHERE v.entry_id = e.id AND v.${column} = ?) AS votes
       FROM entries e
       LEFT JOIN columns c ON c.id = e.column_id
       LEFT JOIN entries b ON b.id = c.board_id
       WHERE e.id = ?`,
    )
    .get(ballot.id, entryId) as unknown as VotingRow & {
    type: EntryType;
    archived_at: string | null;
    board_id: string;
    votes: number | null;
  };
  if (entry.type !== 'card' && entry.type !== 'link') {
    throw new DomainError(400, m.only_cards_and_links_can_have_votes());
  }
  const before = Number(entry.votes ?? 0);
  if (count === before) return;
  if (count > before) {
    const { enabled, limit, stackable } = toVoting(entry);
    if (!enabled) throw new DomainError(400, m.voting_is_turned_off_on_this_board());
    if (entry.archived_at) throw new DomainError(400, m.archived_entries_cannot_get_votes());
    if (count > 1 && !stackable) {
      throw new DomainError(400, m.each_entry_can_only_get_one_vote());
    }
    if (limit !== null && countUsedVotes(db, ballot, entry.board_id) - before + count > limit) {
      throw new DomainError(400, m.you_can_use_limit_votes({ limit }));
    }
    checkMore(entry.board_id);
  }
  saveVotes(db, ballot, entryId, count);
}

/** Stores a number of votes without checking any rules. Must run inside a transaction. */
export function saveVotes(
  db: DatabaseSync,
  { table, column, id }: Ballot,
  entryId: string,
  count: number,
): void {
  if (count === 0) {
    db.prepare(`DELETE FROM ${table} WHERE entry_id = ? AND ${column} = ?`).run(entryId, id);
  } else {
    db.prepare(
      `INSERT INTO ${table} (entry_id, ${column}, count) VALUES (?, ?, ?)
       ON CONFLICT (entry_id, ${column}) DO UPDATE SET count = excluded.count`,
    ).run(entryId, id, count);
  }
  notifyEntry(db, entryId, { details: true, sidebar: false });
}

/**
 * Sets how many votes the entry has from the user. Votes are not a change of the entry, so viewers
 * can vote.
 */
export function setVotes(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  count: number,
): EntryVoters {
  return withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
    changeVotes(db, ballotOf(actor), entryId, count);
    return listVoters(db, actor, entryId);
  });
}

function requireBoard(db: DatabaseSync, actor: Actor, apiBoardId: string) {
  const id = requireEntry(db, actor, apiBoardId, 'editor', m.board_not_found());
  const board = db.prepare('SELECT id, type, title FROM entries WHERE id = ?').get(id) as {
    id: string;
    type: EntryType;
    title: string;
  };
  if (board.type !== 'board' && board.type !== 'collection') {
    throw new DomainError(404, m.board_not_found());
  }
  return board;
}

/** Changes the rules for the entries directly on a board. Votes that exist already stay. */
export function updateVoting(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  { enabled, limit, stackable }: BoardVoting,
): BoardVoting {
  return withTransaction(db, () => {
    const board = requireBoard(db, actor, apiBoardId);
    const { changes } = db
      .prepare(
        `UPDATE entries SET votes_on = ?1, vote_limit = ?2, votes_stack = ?3
         WHERE id = ?4 AND (votes_on, votes_stack) != (?1, ?3)
           OR id = ?4 AND vote_limit IS NOT ?2`,
      )
      .run(Number(enabled), limit, Number(stackable), board.id);
    if (Number(changes) > 0) {
      logActivity(db, actor, board.id, 'edited', board, { fields: ['voting'] });
      notifyEntry(db, board.id, { sidebar: false });
    }
    return { enabled, limit, stackable };
  });
}

/** Removes the votes of all people and visitors from a board, archived entries included, for a new round. */
export function removeAllVotes(db: DatabaseSync, actor: Actor, apiBoardId: string): void {
  withTransaction(db, () => {
    const board = requireBoard(db, actor, apiBoardId);
    let changes = 0;
    for (const table of ['entry_votes', 'visitor_votes']) {
      const res = db
        .prepare(
          `DELETE FROM ${table} WHERE entry_id IN (
             SELECT e.id FROM entries e JOIN columns c ON c.id = e.column_id WHERE c.board_id = ?)`,
        )
        .run(board.id);
      changes += Number(res.changes);
    }
    if (changes === 0) return;
    logActivity(db, actor, board.id, 'edited', board, { fields: ['votes'] });
    notifyEntry(db, board.id, { sidebar: false });
  });
}
