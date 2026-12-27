import type { DatabaseSync } from 'node:sqlite';
import type { BoardVoting, EntryType, Voter } from '#lib/types.js';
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

/** Lists the people who voted for an entry. Everyone who can see the entry can see them. */
export function listVoters(db: DatabaseSync, actor: Actor, apiEntryId: string): Voter[] {
  const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name AS displayName, v.count
       FROM entry_votes v JOIN users u ON u.id = v.user_id
       WHERE v.entry_id = ? ORDER BY u.username_key`,
    )
    .all(entryId)
    .map((row) => ({ ...row }) as unknown as Voter);
}

/** Votes on archived entries do not count, so people get them back when something is finished. */
function countUsedVotes(db: DatabaseSync, actor: Actor, boardId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(v.count), 0) AS n
       FROM entry_votes v
       JOIN entries e ON e.id = v.entry_id
       JOIN columns c ON c.id = e.column_id
       WHERE v.user_id = ? AND c.board_id = ? AND e.archived_at IS NULL`,
    )
    .get(actor.id, boardId) as { n: number };
  return Number(row.n);
}

/**
 * Sets how many votes the entry has from the user. Votes are not a change of the entry, so viewers
 * can vote. Taking votes back always works, also after the rules of the board have changed.
 */
export function setVotes(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  count: number,
): Voter[] {
  return withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
    const entry = db
      .prepare(
        `SELECT e.type, e.archived_at, c.board_id, b.votes_on, b.vote_limit, b.votes_stack,
           (SELECT v.count FROM entry_votes v WHERE v.entry_id = e.id AND v.user_id = ?) AS votes
         FROM entries e
         LEFT JOIN columns c ON c.id = e.column_id
         LEFT JOIN entries b ON b.id = c.board_id
         WHERE e.id = ?`,
      )
      .get(actor.id, entryId) as unknown as VotingRow & {
      type: EntryType;
      archived_at: string | null;
      board_id: string;
      votes: number | null;
    };
    if (entry.type !== 'card' && entry.type !== 'link') {
      throw new DomainError(400, 'Only cards and links can have votes');
    }
    const before = Number(entry.votes ?? 0);
    if (count === before) return listVoters(db, actor, entryId);
    if (count > before) {
      const { enabled, limit, stackable } = toVoting(entry);
      if (!enabled) throw new DomainError(400, 'Voting is turned off on this board');
      if (entry.archived_at) throw new DomainError(400, 'Archived entries cannot get votes');
      if (count > 1 && !stackable) {
        throw new DomainError(400, 'Each entry can only get one vote from you on this board');
      }
      if (limit !== null && countUsedVotes(db, actor, entry.board_id) - before + count > limit) {
        throw new DomainError(
          400,
          `You can use ${limit} ${limit === 1 ? 'vote' : 'votes'} on this board. Take one back first.`,
        );
      }
    }
    if (count === 0) {
      db.prepare('DELETE FROM entry_votes WHERE entry_id = ? AND user_id = ?').run(
        entryId,
        actor.id,
      );
    } else {
      db.prepare(
        `INSERT INTO entry_votes (entry_id, user_id, count) VALUES (?, ?, ?)
         ON CONFLICT (entry_id, user_id) DO UPDATE SET count = excluded.count`,
      ).run(entryId, actor.id, count);
    }
    notifyEntry(db, entryId, { details: true, sidebar: false });
    return listVoters(db, actor, entryId);
  });
}

function requireBoard(db: DatabaseSync, actor: Actor, apiBoardId: string) {
  const id = requireEntry(db, actor, apiBoardId, 'editor', 'Board not found');
  const board = db.prepare('SELECT id, type, title FROM entries WHERE id = ?').get(id) as {
    id: string;
    type: EntryType;
    title: string;
  };
  if (board.type !== 'board' && board.type !== 'collection') {
    throw new DomainError(404, 'Board not found');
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

/** Removes the votes of all people from a board, archived entries included, for a new round. */
export function removeAllVotes(db: DatabaseSync, actor: Actor, apiBoardId: string): void {
  withTransaction(db, () => {
    const board = requireBoard(db, actor, apiBoardId);
    const { changes } = db
      .prepare(
        `DELETE FROM entry_votes WHERE entry_id IN (
           SELECT e.id FROM entries e JOIN columns c ON c.id = e.column_id WHERE c.board_id = ?)`,
      )
      .run(board.id);
    if (Number(changes) === 0) return;
    logActivity(db, actor, board.id, 'edited', board, { fields: ['votes'] });
    notifyEntry(db, board.id, { sidebar: false });
  });
}
