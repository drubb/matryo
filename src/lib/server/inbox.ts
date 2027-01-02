import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { personName } from '#lib/people.js';
import type { EntryType, InboxItem, InboxKind } from '#lib/types.js';
import {
  accessTo,
  canAccess,
  ownerIdOf,
  toApiId,
  VISIBLE_BOARDS,
  VISIBLE_ENTRY,
  visibleBoardsParams,
  type Actor,
} from './access.js';
import { locationOf } from './board-path.js';
import { withTransaction } from './db.js';
import { notifyInbox } from './events.js';
import { queuePush } from './push.js';
import { wantsInboxItem } from './settings.js';

export const INBOX_RETENTION_DAYS = 90;
export const INBOX_PAGE_SIZE = 50;

interface InboxRow {
  id: number;
  kind: InboxKind;
  count: number;
  due_date: string | null;
  read_at: string | null;
  created_at: string;
  username: string | null;
  display_name: string;
  entry_id: string;
  type: EntryType;
  title: string;
  archived_at: string | null;
  board_id: string | null;
  column_title: string | null;
  parent_visible: number | null;
}

/**
 * Reminders that nobody has read wait while their entry is done, and come back when it is open again.
 * The condition needs the aliases `i` and `e`.
 */
const IS_WAITING = `(i.kind = 'due' AND i.read_at IS NULL AND e.done_at IS NOT NULL)`;

/** Everything in a user's inbox about entries they can see. Bind `visibleBoardsParams` first. */
const FROM_VISIBLE_ITEMS = `FROM inbox_items i
  JOIN entries e ON e.id = i.entry_id
  LEFT JOIN columns c ON c.id = e.column_id
  LEFT JOIN users u ON u.id = i.actor_id
  WHERE i.user_id = ? AND NOT ${IS_WAITING} AND ${VISIBLE_ENTRY}`;

/**
 * Tells a user about something that somebody else did. Items only point to the entry, so they show
 * its current title, and nothing at all to people who can no longer see it. Must run inside a
 * transaction, after the change itself.
 */
export function addInboxItem(
  db: DatabaseSync,
  item: { userId: number; actorId: number; kind: InboxKind; entryId: string },
): void {
  const { userId, actorId, kind, entryId } = item;
  if (userId === actorId || !wantsInboxItem(db, userId, kind)) return;
  const user = db
    .prepare('SELECT root_board_id FROM users WHERE id = ? AND disabled_at IS NULL')
    .get(userId) as { root_board_id: string } | undefined;
  if (!user) return;
  const receiver: Actor = { id: userId, rootBoardId: user.root_board_id };
  if (!canAccess(db, receiver, entryId, 'viewer')) return;

  // As long as nobody has read it, one item stands for everything of its kind.
  const unread = db
    .prepare(
      `DELETE FROM inbox_items WHERE user_id = ? AND entry_id = ? AND kind = ? AND read_at IS NULL
       RETURNING count`,
    )
    .get(userId, entryId, kind) as { count: number } | undefined;
  const { lastInsertRowid } = db
    .prepare(
      'INSERT INTO inbox_items (user_id, entry_id, kind, actor_id, count) VALUES (?, ?, ?, ?, ?)',
    )
    .run(userId, entryId, kind, actorId, (unread?.count ?? 0) + 1);
  notifyInbox([userId]);
  queuePush(db, receiver, Number(lastInsertRowid));
}

/** Tells everyone who has to do with an entry about a comment. */
export function announceComment(db: DatabaseSync, actor: Actor, entryId: string): void {
  const rows = db
    .prepare(
      `SELECT created_by AS id FROM entries WHERE id = ?1 AND created_by IS NOT NULL
       UNION SELECT user_id FROM entry_assignees WHERE entry_id = ?1
       UNION SELECT user_id FROM comments WHERE entry_id = ?1 AND user_id IS NOT NULL`,
    )
    .all(entryId) as Array<{ id: number }>;
  const people = new Set(rows.map((r) => r.id));
  const { created_by } = db.prepare('SELECT created_by FROM entries WHERE id = ?').get(entryId) as {
    created_by: number | null;
  };
  // Nobody knows who created entries from before schema v15, so ask the owner instead.
  if (created_by === null) people.add(ownerIdOf(db, entryId)!);
  for (const userId of people) {
    addInboxItem(db, { userId, actorId: actor.id, kind: 'commented', entryId });
  }
}

/** Removes reminders that nobody has read yet, because the due date has changed. */
export function withdrawReminders(db: DatabaseSync, entryId: string): void {
  const rows = db
    .prepare(
      `DELETE FROM inbox_items WHERE entry_id = ? AND kind = 'due' AND read_at IS NULL
       RETURNING user_id`,
    )
    .all(entryId) as Array<{ user_id: number }>;
  if (rows.length > 0) notifyInbox(rows.map((r) => r.user_id));
}

/** Updates the counters of everyone with an unread reminder, after the entry was done or reopened. */
export function notifyReminders(db: DatabaseSync, entryId: string): void {
  const rows = db
    .prepare(
      `SELECT DISTINCT user_id FROM inbox_items
       WHERE entry_id = ? AND kind = 'due' AND read_at IS NULL`,
    )
    .all(entryId) as Array<{ user_id: number }>;
  if (rows.length > 0) notifyInbox(rows.map((r) => r.user_id));
}

/** Removes an assignment nobody has read about yet, because it has ended. */
export function withdrawAssignment(db: DatabaseSync, userId: number, entryId: string): void {
  const { changes } = db
    .prepare(
      `DELETE FROM inbox_items
       WHERE user_id = ? AND entry_id = ? AND kind = 'assigned' AND read_at IS NULL`,
    )
    .run(userId, entryId);
  if (Number(changes) > 0) notifyInbox([userId]);
}

/** Puts back items from the trash. Accounts may have been deleted since, and access taken away. */
export function restoreInboxItems(
  db: DatabaseSync,
  items: Array<Record<string, SQLInputValue>>,
): void {
  const insert = db.prepare(
    `INSERT INTO inbox_items
       (user_id, entry_id, kind, actor_id, count, due_date, created_at, read_at)
     SELECT id, ?, ?, (SELECT id FROM users WHERE id = ?), ?, ?, ?, ? FROM users WHERE id = ?`,
  );
  const user = db.prepare('SELECT id, root_board_id FROM users WHERE id = ?');
  for (const i of items) {
    const row = user.get(i.user_id) as { id: number; root_board_id: string } | undefined;
    const actor = row && { id: row.id, rootBoardId: row.root_board_id };
    if (!actor || !canAccess(db, actor, String(i.entry_id), 'viewer')) continue;
    insert.run(
      i.entry_id,
      i.kind,
      i.actor_id,
      i.count,
      i.due_date,
      i.created_at,
      i.read_at,
      i.user_id,
    );
    notifyInbox([actor.id]);
  }
}

export function countUnread(db: DatabaseSync, actor: Actor): number {
  const row = db
    .prepare(`${VISIBLE_BOARDS} SELECT COUNT(*) AS n ${FROM_VISIBLE_ITEMS} AND i.read_at IS NULL`)
    .get(...visibleBoardsParams(actor), actor.id) as { n: number };
  return Number(row.n);
}

const SELECT_ITEMS = `${VISIBLE_BOARDS}
  SELECT i.id, i.kind, i.count, i.due_date, i.read_at, i.created_at, u.username, u.display_name,
    e.id AS entry_id, e.type, e.title, e.archived_at, c.board_id, c.title AS column_title,
    c.board_id IN (SELECT id FROM visible_boards) AS parent_visible
  ${FROM_VISIBLE_ITEMS}`;

/** Lists what is in the inbox, newest first. */
export function listInbox(
  db: DatabaseSync,
  actor: Actor,
  limit = INBOX_PAGE_SIZE,
): { items: InboxItem[]; hasMore: boolean } {
  const rows = db
    .prepare(`${SELECT_ITEMS} ORDER BY i.id DESC LIMIT ?`)
    .all(...visibleBoardsParams(actor), actor.id, limit + 1) as unknown as InboxRow[];
  return {
    items: rows.slice(0, limit).map((row) => mapItem(db, actor, row)),
    hasMore: rows.length > limit,
  };
}

/** Reads single items, as far as they still exist, are unread, and can be seen. */
export function getUnreadItems(db: DatabaseSync, actor: Actor, ids: number[]): InboxItem[] {
  const read = db.prepare(`${SELECT_ITEMS} AND i.read_at IS NULL AND i.id = ?`);
  return ids.flatMap((id) => {
    const row = read.get(...visibleBoardsParams(actor), actor.id, id);
    return row ? [mapItem(db, actor, row as unknown as InboxRow)] : [];
  });
}

function mapItem(db: DatabaseSync, actor: Actor, row: InboxRow): InboxItem {
  const isContainer = row.type === 'board' || row.type === 'collection';
  return {
    id: row.id,
    kind: row.kind,
    count: row.count,
    dueDate: row.due_date,
    person:
      row.username === null
        ? m.deleted_account()
        : personName({ username: row.username, displayName: row.display_name }),
    entry: {
      id: toApiId(actor, row.entry_id),
      type: row.type,
      title: row.title,
      boardId: toApiId(actor, isContainer ? row.entry_id : row.board_id!),
    },
    // Someone who sees a shared board from the inside must not learn what is around it.
    location: row.parent_visible ? locationOf(db, actor, row.board_id!, row.column_title) : null,
    canEdit: accessTo(db, actor, row.entry_id) !== 'viewer',
    isArchived: row.archived_at !== null,
    isRead: row.read_at !== null,
    createdAt: row.created_at,
  };
}

/** Marks single items as read, or all up to the newest one the user has seen. */
export function markAsRead(
  db: DatabaseSync,
  actor: Actor,
  target: { ids: number[] } | { upTo: number },
): void {
  withTransaction(db, () => {
    const [condition, values] =
      'upTo' in target
        ? ['id <= ?', [target.upTo]]
        : [`id IN (${target.ids.map(() => '?').join(', ')})`, target.ids];
    const { changes } = db
      .prepare(
        `UPDATE inbox_items SET read_at = datetime('now')
         WHERE user_id = ? AND read_at IS NULL AND ${condition} AND id NOT IN (
           SELECT i.id FROM inbox_items i JOIN entries e ON e.id = i.entry_id
           WHERE i.user_id = ? AND ${IS_WAITING})`,
      )
      .run(actor.id, ...values, actor.id);
    if (Number(changes) > 0) notifyInbox([actor.id]);
  });
}

export function purgeOldInboxItems(db: DatabaseSync, retentionDays = INBOX_RETENTION_DAYS): number {
  return Number(
    db
      .prepare(`DELETE FROM inbox_items WHERE created_at <= datetime('now', ?)`)
      .run(`-${retentionDays} days`).changes,
  );
}
