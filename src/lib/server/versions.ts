import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { personName } from '#lib/people.js';
import type { EntryVersion } from '#lib/types.js';
import { ANCESTORS, canAccess, requireEntry, SUBTREE, type Actor } from './access.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { syncEntryUploads } from './upload-access.js';

/** Older versions of an entry are dropped. */
export const MAX_VERSIONS = 50;
/** Changes by the same person within this time count as one. */
const MERGE_WINDOW = '-10 minutes';

interface VersionText {
  title: string;
  description: string;
  url: string | null;
}

/**
 * Keeps the text of an entry from before a change. Call it in the transaction of the change, and
 * `syncEntryUploads` after it. IDs are database IDs.
 */
export function keepVersion(
  db: DatabaseSync,
  actor: Actor,
  entryId: string,
  before: VersionText,
): void {
  const tokenName = actor.tokenName ?? '';
  // Not extended by further changes, so somebody who saves all the time still gets versions.
  const merged = db
    .prepare(
      `SELECT 1 AS hit FROM entry_versions
       WHERE id = (SELECT MAX(id) FROM entry_versions WHERE entry_id = ?)
         AND user_id = ? AND token_name = ? AND created_at > datetime('now', '${MERGE_WINDOW}')`,
    )
    .get(entryId, actor.id, tokenName);
  if (merged) return;
  db.prepare(
    `INSERT INTO entry_versions (entry_id, user_id, token_name, title, description, url)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(entryId, actor.id, tokenName, before.title, before.description, before.url);
  db.prepare(
    `DELETE FROM entry_versions WHERE entry_id = ? AND id <= (
       SELECT id FROM entry_versions WHERE entry_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)`,
  ).run(entryId, entryId, MAX_VERSIONS);
}

/**
 * Hides the versions of everything inside an entry from everybody but the owner. For when new
 * people get to see the entry, since the versions were written before that.
 */
export function hideVersions(db: DatabaseSync, entryId: string): void {
  db.prepare(
    `${SUBTREE} UPDATE entry_versions SET owner_only = 1
     WHERE entry_id IN (SELECT id FROM subtree)`,
  ).run(entryId);
}

/** Lists earlier versions, newest first. Members only see those from the time they had access. */
export function listVersions(db: DatabaseSync, actor: Actor, apiEntryId: string): EntryVersion[] {
  const entryId = requireEntry(db, actor, apiEntryId, 'editor');
  const isOwner = canAccess(db, actor, entryId, 'owner');
  const membership = isOwner
    ? null
    : (db
        .prepare(
          `${ANCESTORS} SELECT MIN(created_at) AS since FROM board_members
           WHERE user_id = ? AND board_id IN (SELECT id FROM ancestors)`,
        )
        .get(entryId, actor.id) as { since: string });
  const rows = db
    .prepare(
      `SELECT v.*, u.username, u.display_name
       FROM entry_versions v LEFT JOIN users u ON u.id = v.user_id
       WHERE v.entry_id = ? AND (? OR (v.owner_only = 0 AND v.created_at > ?))
       ORDER BY v.id DESC`,
    )
    .all(entryId, Number(isOwner), membership?.since ?? '') as unknown as Array<
    VersionText & {
      id: number;
      token_name: string;
      created_at: string;
      username: string | null;
      display_name: string;
    }
  >;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    url: r.url,
    replacedAt: r.created_at,
    replacedBy:
      r.username === null
        ? m.deleted_account()
        : personName({ username: r.username, displayName: r.display_name }),
    tokenName: r.token_name || null,
  }));
}

/** Deletes all earlier versions of an entry for good. */
export function deleteVersions(db: DatabaseSync, actor: Actor, apiEntryId: string): void {
  withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'editor');
    if (!canAccess(db, actor, entryId, 'owner')) {
      throw new DomainError(403, m.only_the_owner_can_delete_earlier_versions());
    }
    db.prepare('DELETE FROM entry_versions WHERE entry_id = ?').run(entryId);
    syncEntryUploads(db, actor, entryId);
  });
}

/** Adds versions that were in the trash together with their entries. */
export function restoreVersions(
  db: DatabaseSync,
  rows: Array<Record<string, SQLInputValue>>,
  ownerOnly: boolean,
): void {
  const insert = db.prepare(
    `INSERT INTO entry_versions
       (entry_id, user_id, token_name, title, description, url, owner_only, created_at)
     VALUES (?, (SELECT id FROM users WHERE id = ?), ?, ?, ?, ?, ?, ?)`,
  );
  for (const v of rows) {
    insert.run(
      v.entry_id,
      v.user_id,
      v.token_name,
      v.title,
      v.description,
      v.url,
      ownerOnly ? 1 : v.owner_only,
      v.created_at,
    );
  }
}
