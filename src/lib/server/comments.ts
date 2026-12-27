import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { personName } from '#lib/people.js';
import type { EntryComment, EntryType } from '#lib/types.js';
import { accessTo, requireEntry, type Actor } from './access.js';
import { logActivity } from './activity.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { announceComment } from './inbox.js';

interface CommentRow {
  id: string;
  user_id: number | null;
  author_name: string;
  username: string | null;
  display_name: string;
  body: string;
  created_at: string;
  updated_at: string | null;
}

const COMMENT_SELECT = `SELECT c.id, c.user_id, c.author_name, u.username, u.display_name, c.body,
  c.created_at, c.updated_at
  FROM comments c LEFT JOIN users u ON u.id = c.user_id`;

function authorOf(row: CommentRow): string {
  if (row.username !== null) {
    return personName({ username: row.username, displayName: row.display_name });
  }
  return row.author_name ? m.name_imported({ name: row.author_name }) : m.deleted_account();
}

function mapComment(
  db: DatabaseSync,
  actor: Actor,
  entryId: string,
  row: CommentRow,
): EntryComment {
  const access = accessTo(db, actor, entryId);
  const canEdit = access !== 'viewer' && row.user_id === actor.id;
  return {
    id: row.id,
    author: authorOf(row),
    body: row.body,
    createdAt: row.created_at,
    isEdited: row.updated_at !== null,
    canEdit,
    canDelete: canEdit || access === 'owner',
  };
}

function readComment(
  db: DatabaseSync,
  actor: Actor,
  entryId: string,
  commentId: string,
): EntryComment {
  const row = db
    .prepare(`${COMMENT_SELECT} WHERE c.id = ? AND c.entry_id = ?`)
    .get(commentId, entryId) as unknown as CommentRow | undefined;
  if (!row) throw new DomainError(404, m.comment_not_found());
  return mapComment(db, actor, entryId, row);
}

export function listComments(db: DatabaseSync, actor: Actor, apiEntryId: string): EntryComment[] {
  const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
  const rows = db
    .prepare(`${COMMENT_SELECT} WHERE c.entry_id = ? ORDER BY c.created_at ASC, c.rowid ASC`)
    .all(entryId) as unknown as CommentRow[];
  return rows.map((row) => mapComment(db, actor, entryId, row));
}

export function addComment(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  body: string,
): EntryComment {
  return withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'editor');
    const entry = db
      .prepare(
        `SELECT e.type, e.title, c.board_id
         FROM entries e LEFT JOIN columns c ON c.id = e.column_id WHERE e.id = ?`,
      )
      .get(entryId) as { type: EntryType; title: string; board_id: string };
    if (entry.type !== 'card' && entry.type !== 'link') {
      throw new DomainError(400, m.only_cards_and_links_can_have_comments());
    }
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO comments (id, entry_id, user_id, body) VALUES (?, ?, ?, ?)').run(
      id,
      entryId,
      actor.id,
      body,
    );
    logActivity(db, actor, entry.board_id, 'commented', { id: entryId, ...entry });
    announceComment(db, actor, entryId);
    notifyEntry(db, entryId, { details: true, sidebar: false });
    return readComment(db, actor, entryId, id);
  });
}

export function updateComment(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  commentId: string,
  body: string,
): EntryComment {
  return withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'editor');
    if (!readComment(db, actor, entryId, commentId).canEdit) {
      throw new DomainError(403, m.only_the_author_can_change_this_comment());
    }
    db.prepare(`UPDATE comments SET body = ?, updated_at = datetime('now') WHERE id = ?`).run(
      body,
      commentId,
    );
    notifyEntry(db, entryId, { details: true, sidebar: false });
    return readComment(db, actor, entryId, commentId);
  });
}

export function deleteComment(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  commentId: string,
): void {
  withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'editor');
    if (!readComment(db, actor, entryId, commentId).canDelete) {
      throw new DomainError(403, m.only_the_author_or_the_owner_of());
    }
    db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
    notifyEntry(db, entryId, { details: true, sidebar: false });
  });
}
