import type { DatabaseSync } from 'node:sqlite';
import type { EntryType, Person } from '#lib/types.js';
import { audienceOf, requireEntry, type Actor } from './access.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';

/** Lists the people who voted for an entry. Everyone who can see the entry can see them. */
export function listVoters(db: DatabaseSync, actor: Actor, apiEntryId: string): Person[] {
  const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name AS displayName
       FROM entry_votes v JOIN users u ON u.id = v.user_id
       WHERE v.entry_id = ? ORDER BY u.username_key`,
    )
    .all(entryId)
    .map((row) => ({ ...row }) as unknown as Person);
}

/** Adds the user's vote or takes it back. Votes are not a change of the entry, so viewers can vote. */
export function setVote(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  voted: boolean,
): Person[] {
  return withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
    const { type } = db.prepare('SELECT type FROM entries WHERE id = ?').get(entryId) as {
      type: EntryType;
    };
    if (type !== 'card' && type !== 'link') {
      throw new DomainError(400, 'Only cards and links can have votes');
    }
    if (voted && audienceOf(db, entryId).length < 2) {
      throw new DomainError(400, 'Only entries on shared boards can have votes');
    }
    const { changes } = db
      .prepare(
        voted
          ? 'INSERT OR IGNORE INTO entry_votes (entry_id, user_id) VALUES (?, ?)'
          : 'DELETE FROM entry_votes WHERE entry_id = ? AND user_id = ?',
      )
      .run(entryId, actor.id);
    if (Number(changes) > 0) notifyEntry(db, entryId, { details: true, sidebar: false });
    return listVoters(db, actor, entryId);
  });
}
