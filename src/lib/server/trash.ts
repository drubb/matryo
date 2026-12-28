import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { EntryType, TrashItem } from '#lib/types.js';
import { personName } from '#lib/people.js';
import { audienceOf, canAccess, toApiId, type Actor } from './access.js';
import { logActivity } from './activity.js';
import { restoreAttachments } from './attachments.js';
import { withTransaction } from './db.js';
import { restorePerson } from './entry-people.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { restoreInboxItems } from './inbox.js';
import { syncEntryUploads } from './upload-access.js';
import { uploadNamesIn } from './upload-refs.js';
import { restoreVersions } from './versions.js';

export const TRASH_RETENTION_DAYS = 30;

type Row = Record<string, SQLInputValue>;

interface TrashPayload {
  /** ID of the deleted entry or column itself. */
  rootId: string;
  entries: Row[];
  columns: Row[];
  entryLabels: Array<{ entry_id: string; label_id: string }>;
  /** Absent in items from before schema v4, like the two favorite lists. */
  entryUploads?: Array<{ entry_id: string; filename: string }>;
  favoriteEntries?: Array<{ user_id: number; entry_id: string }>;
  favoriteColumns?: Array<{ user_id: number; column_id: string }>;
  /** Absent in items from before boards could be shared. */
  boardMembers?: Array<{ board_id: string; user_id: number; role: string; created_at: string }>;
  /** Absent in items from before schema v6, like the comments. */
  assignees?: Array<{ entry_id: string; user_id: number }>;
  comments?: Row[];
  /** Absent in items from before schema v11, like the people who could see the item. */
  versions?: Row[];
  audience?: number[];
  /** Absent in items from before schema v12. */
  attachments?: Row[];
  /** Absent in items from before schema v14. */
  votes?: Array<{
    entry_id: string;
    user_id: number;
    /** Absent in items from before schema v16. */
    count?: number;
  }>;
  /** Absent in items from before schema v15. */
  inboxItems?: Row[];
  /** Absent in items from before schema v18, like the votes of visitors. */
  publicLinks?: Row[];
  visitorVotes?: Row[];
}

interface RawTrashRow {
  id: string;
  kind: 'entry' | 'column';
  type: EntryType | 'column';
  title: string;
  location: string;
  origin_board_id: string;
  origin_column_id: string | null;
  origin_position: number;
  item_count: number;
  payload_json: string;
  deleted_at: string;
  user_id: number;
}

function collectSubtree(
  db: DatabaseSync,
  kind: 'entry' | 'column',
  id: string,
  boardId: string,
): TrashPayload {
  const seed = kind === 'entry' ? 'id = ?' : 'column_id = ?';
  const subtree = `WITH RECURSIVE subtree(id) AS (
    SELECT id FROM entries WHERE ${seed}
    UNION
    SELECT e.id FROM subtree s
    JOIN columns c ON c.board_id = s.id
    JOIN entries e ON e.column_id = c.id
  )`;
  const entries = db
    .prepare(`${subtree} SELECT e.* FROM entries e JOIN subtree s ON s.id = e.id`)
    .all(id) as Row[];
  const columns = db
    .prepare(`${subtree} SELECT c.* FROM columns c JOIN subtree s ON s.id = c.board_id`)
    .all(id) as Row[];
  if (kind === 'column') {
    columns.push(db.prepare('SELECT * FROM columns WHERE id = ?').get(id) as Row);
  }
  const entryLabels = db
    .prepare(
      `${subtree} SELECT el.entry_id, el.label_id FROM entry_labels el JOIN subtree s ON s.id = el.entry_id`,
    )
    .all(id) as unknown as TrashPayload['entryLabels'];
  const entryUploads = db
    .prepare(
      `${subtree} SELECT u.entry_id, u.filename FROM entry_uploads u JOIN subtree s ON s.id = u.entry_id`,
    )
    .all(id) as unknown as TrashPayload['entryUploads'];
  const favoriteEntries = db
    .prepare(
      `${subtree} SELECT f.user_id, f.entry_id FROM favorite_entries f JOIN subtree s ON s.id = f.entry_id`,
    )
    .all(id) as unknown as TrashPayload['favoriteEntries'];
  const columnFavorites = db.prepare(
    'SELECT user_id, column_id FROM favorite_columns WHERE column_id = ?',
  );
  const favoriteColumns = columns.flatMap((c) => columnFavorites.all(c.id)) as unknown as Array<{
    user_id: number;
    column_id: string;
  }>;
  const boardMembers = db
    .prepare(
      `${subtree} SELECT m.board_id, m.user_id, m.role, m.created_at
       FROM board_members m JOIN subtree s ON s.id = m.board_id`,
    )
    .all(id) as unknown as TrashPayload['boardMembers'];
  const assignees = db
    .prepare(
      `${subtree} SELECT a.entry_id, a.user_id FROM entry_assignees a JOIN subtree s ON s.id = a.entry_id`,
    )
    .all(id) as unknown as TrashPayload['assignees'];
  const comments = db
    .prepare(
      `${subtree} SELECT c.* FROM comments c JOIN subtree s ON s.id = c.entry_id ORDER BY c.rowid`,
    )
    .all(id) as Row[];
  const versions = db
    .prepare(
      `${subtree} SELECT v.* FROM entry_versions v JOIN subtree s ON s.id = v.entry_id ORDER BY v.id`,
    )
    .all(id) as Row[];
  const attachments = db
    .prepare(
      `${subtree} SELECT a.* FROM attachments a JOIN subtree s ON s.id = a.entry_id
       WHERE a.deleted_at IS NULL ORDER BY a.rowid`,
    )
    .all(id) as Row[];
  const votes = db
    .prepare(
      `${subtree} SELECT v.entry_id, v.user_id, v.count FROM entry_votes v JOIN subtree s ON s.id = v.entry_id`,
    )
    .all(id) as unknown as TrashPayload['votes'];
  const inboxItems = db
    .prepare(
      `${subtree} SELECT i.* FROM inbox_items i JOIN subtree s ON s.id = i.entry_id ORDER BY i.id`,
    )
    .all(id) as Row[];
  const publicLinks = db
    .prepare(`${subtree} SELECT p.* FROM public_links p JOIN subtree s ON s.id = p.board_id`)
    .all(id) as Row[];
  const visitorVotes = db
    .prepare(`${subtree} SELECT v.* FROM visitor_votes v JOIN subtree s ON s.id = v.entry_id`)
    .all(id) as Row[];
  return {
    rootId: id,
    entries,
    columns,
    entryLabels,
    entryUploads,
    favoriteEntries,
    favoriteColumns,
    boardMembers,
    assignees,
    comments,
    versions,
    attachments,
    votes,
    inboxItems,
    publicLinks,
    visitorVotes,
    audience: audienceOf(db, boardId),
  };
}

/**
 * Stores a restorable copy of an entry or column subtree in the owner's trash, whoever deletes it.
 * Call inside the deleting transaction. IDs are database IDs.
 */
export function moveToTrash(
  db: DatabaseSync,
  ownerId: number | null,
  deletedBy: number,
  item: {
    kind: 'entry' | 'column';
    id: string;
    type: EntryType | 'column';
    title: string;
    location: string;
    boardId: string;
    columnId: string | null;
    position: number;
  },
): string {
  const payload = collectSubtree(db, item.kind, item.id, item.boardId);
  const trashId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO trash (id, user_id, deleted_by, kind, type, title, location, origin_board_id, origin_column_id,
       origin_position, item_count, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    trashId,
    ownerId,
    deletedBy,
    item.kind,
    item.type,
    item.title,
    item.location,
    item.boardId,
    item.columnId,
    item.position,
    payload.entries.length - (item.kind === 'entry' ? 1 : 0),
    JSON.stringify(payload),
  );
  return trashId;
}

export function listTrash(db: DatabaseSync, actor: Actor): TrashItem[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.type, t.title, t.location, t.item_count, t.deleted_at, u.username, u.display_name
       FROM trash t LEFT JOIN users u ON u.id = t.deleted_by AND u.id != t.user_id
       WHERE t.user_id = ? ORDER BY t.deleted_at DESC, t.rowid DESC`,
    )
    .all(actor.id) as unknown as Array<
    RawTrashRow & { username: string | null; display_name: string }
  >;
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    location: r.location,
    itemCount: Number(r.item_count),
    deletedAt: r.deleted_at,
    deletedBy: r.username && personName({ username: r.username, displayName: r.display_name }),
  }));
}

export function countTrash(db: DatabaseSync, actor: Actor): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM trash WHERE user_id = ?').get(actor.id);
  return Number((row as { n: number }).n);
}

/** Inserts a stored row, keeping only columns the current schema knows. */
function insertRow(db: DatabaseSync, table: 'entries' | 'columns', row: Row): void {
  const known = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
    (c) => c.name,
  );
  const names = known.filter((name) => name in row);
  db.prepare(
    `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
  ).run(...names.map((name) => row[name]));
}

function firstColumnOf(db: DatabaseSync, boardId: string): string | null {
  const row = db
    .prepare(
      'SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC LIMIT 1',
    )
    .get(boardId) as { id: string } | undefined;
  return row?.id ?? null;
}

/** Moves the entries of a deleted column into a collection, which cannot have more columns. */
function dissolveColumn(db: DatabaseSync, payload: TrashPayload, collectionId: string): void {
  const columnId = firstColumnOf(db, collectionId)!;
  const { next } = db
    .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM entries WHERE column_id = ?')
    .get(columnId) as { next: number };
  payload.entries
    .filter((e) => e.column_id === payload.rootId)
    .sort((a, b) => Number(a.position) - Number(b.position))
    .forEach((e, idx) => {
      e.column_id = columnId;
      e.position = next + idx;
    });
  payload.columns = payload.columns.filter((c) => c.id !== payload.rootId);
  payload.favoriteColumns = payload.favoriteColumns?.filter((f) => f.column_id !== payload.rootId);
}

function restoreFavorites(db: DatabaseSync, owner: Actor, payload: TrashPayload): void {
  // Older items store favorites on the rows themselves. They all belong to the first account.
  const marked = (rows: Row[]) => rows.filter((r) => r.is_favorite).map((r) => r.id as string);
  const entries =
    payload.favoriteEntries ??
    marked(payload.entries).map((id) => ({ user_id: owner.id, entry_id: id }));
  const columns =
    payload.favoriteColumns ??
    marked(payload.columns).map((id) => ({ user_id: owner.id, column_id: id }));
  // Accounts may have been deleted since.
  const addEntry = db.prepare(
    `INSERT OR IGNORE INTO favorite_entries (user_id, entry_id)
     SELECT id, ? FROM users WHERE id = ?`,
  );
  const addColumn = db.prepare(
    `INSERT OR IGNORE INTO favorite_columns (user_id, column_id)
     SELECT id, ? FROM users WHERE id = ?`,
  );
  for (const f of entries) addEntry.run(f.entry_id, f.user_id);
  for (const f of columns) addColumn.run(f.column_id, f.user_id);
}

/**
 * Restores a trashed item to its original place, falling back to the original board's
 * first column and then to Home when the original location no longer exists. If neither can have
 * columns, a deleted column only gives back its entries. People who deleted
 * something from a shared board can undo that, but only into the board it came from.
 */
export function restoreFromTrash(db: DatabaseSync, actor: Actor, trashId: string): RestoredItem {
  return withTransaction(db, () => applyRestore(db, actor, trashId));
}

/**
 * Restores several items or, if one of them cannot be restored, none. The last one comes first,
 * so items that were deleted in this order return to where they were.
 */
export function restoreAllFromTrash(db: DatabaseSync, actor: Actor, trashIds: string[]): number {
  return withTransaction(db, () => {
    for (const id of trashIds.toReversed()) applyRestore(db, actor, id);
    return trashIds.length;
  });
}

interface RestoredItem {
  kind: 'entry' | 'column';
  id: string;
  boardId: string;
  title: string;
}

function applyRestore(db: DatabaseSync, actor: Actor, trashId: string): RestoredItem {
  const item = db
    .prepare('SELECT * FROM trash WHERE id = ? AND (user_id = ? OR deleted_by = ?)')
    .get(trashId, actor.id, actor.id) as RawTrashRow | undefined;
  if (!item) throw new DomainError(404, m.this_item_is_no_longer_in_the());
  const ownerRow = db.prepare('SELECT root_board_id FROM users WHERE id = ?').get(item.user_id) as {
    root_board_id: string;
  };
  const owner: Actor = { id: item.user_id, rootBoardId: ownerRow.root_board_id };
  const payload = JSON.parse(item.payload_json) as TrashPayload;

  const entryExists = db.prepare('SELECT 1 AS hit FROM entries WHERE id = ?');
  const columnExists = db.prepare('SELECT 1 AS hit FROM columns WHERE id = ?');
  if (
    payload.entries.some((e) => entryExists.get(e.id)) ||
    payload.columns.some((c) => columnExists.get(c.id))
  ) {
    throw new DomainError(409, m.title_already_exists_in_the_workspace({ title: item.title }));
  }

  // Entries and columns reference each other, so check foreign keys at commit instead.
  db.exec('PRAGMA defer_foreign_keys = ON;');

  // The original board may be gone, or belong to someone else by now.
  const originBoardId =
    canAccess(db, owner, item.origin_board_id, 'owner') &&
    canAccess(db, actor, item.origin_board_id, 'editor')
      ? item.origin_board_id
      : owner.rootBoardId;
  let boardId: string;
  if (item.kind === 'column') {
    const isBoard = db.prepare(`SELECT 1 AS hit FROM entries WHERE id = ? AND type = 'board'`);
    const target = [originBoardId, owner.rootBoardId].find((id) => isBoard.get(id));
    boardId = target ?? originBoardId;
    if (target) {
      const column = payload.columns.find((c) => c.id === payload.rootId)!;
      column.board_id = boardId;
      db.prepare(
        'UPDATE columns SET position = position + 1 WHERE board_id = ? AND position >= ?',
      ).run(boardId, item.origin_position);
      column.position = item.origin_position;
    } else {
      dissolveColumn(db, payload, boardId);
    }
  } else {
    const originColumn = db
      .prepare('SELECT id FROM columns WHERE id = ? AND board_id = ?')
      .get(item.origin_column_id, originBoardId) as { id: string } | undefined;
    const columnId =
      originColumn?.id ?? firstColumnOf(db, originBoardId) ?? firstColumnOf(db, owner.rootBoardId);
    if (!columnId) {
      throw new DomainError(400, m.add_a_column_to_home_before_restoring());
    }
    boardId = (
      db.prepare('SELECT board_id FROM columns WHERE id = ?').get(columnId) as {
        board_id: string;
      }
    ).board_id;
    const root = payload.entries.find((e) => e.id === payload.rootId)!;
    root.column_id = columnId;
    root.position = item.origin_position;
    if (!root.archived_at)
      db.prepare(
        `UPDATE entries SET position = position + 1
       WHERE column_id = ? AND archived_at IS NULL AND position >= ?`,
      ).run(columnId, item.origin_position);
  }

  if (!canAccess(db, actor, boardId, 'editor')) {
    throw new DomainError(403, m.only_the_owner_of_the_board_can());
  }

  for (const row of payload.columns) insertRow(db, 'columns', row);
  for (const row of payload.entries) insertRow(db, 'entries', row);
  const insertLabel = db.prepare(
    `INSERT OR IGNORE INTO entry_labels (entry_id, label_id)
     SELECT ?, id FROM labels WHERE id = ? AND user_id = ?`,
  );
  for (const l of payload.entryLabels) insertLabel.run(l.entry_id, l.label_id, owner.id);
  restoreFavorites(db, owner, payload);
  // Accounts may have been deleted since.
  const insertMember = db.prepare(
    `INSERT INTO board_members (board_id, user_id, role, created_at)
     SELECT ?, id, ?, ? FROM users WHERE id = ? AND id != ?`,
  );
  for (const member of payload.boardMembers ?? []) {
    insertMember.run(member.board_id, member.role, member.created_at, member.user_id, owner.id);
  }

  for (const a of payload.assignees ?? []) {
    restorePerson(db, 'entry_assignees', a.entry_id, a.user_id);
  }
  for (const v of payload.votes ?? []) {
    restorePerson(db, 'entry_votes', v.entry_id, v.user_id, v.count);
  }
  const insertComment = db.prepare(
    `INSERT INTO comments (id, entry_id, user_id, author_name, body, created_at, updated_at)
     VALUES (?, ?, (SELECT id FROM users WHERE id = ?), ?, ?, ?, ?)`,
  );
  for (const c of payload.comments ?? []) {
    insertComment.run(
      c.id,
      c.entry_id,
      c.user_id,
      c.author_name,
      c.body,
      c.created_at,
      c.updated_at,
    );
  }

  const insertPublicLink = db.prepare(
    `INSERT INTO public_links (board_id, token, expires_at, votes_on, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const p of payload.publicLinks ?? []) {
    insertPublicLink.run(p.board_id, p.token, p.expires_at, p.votes_on, p.created_at);
  }
  const insertVisitorVotes = db.prepare(
    'INSERT INTO visitor_votes (entry_id, visitor_id, count) VALUES (?, ?, ?)',
  );
  for (const v of payload.visitorVotes ?? []) {
    insertVisitorVotes.run(v.entry_id, v.visitor_id, v.count);
  }

  restoreInboxItems(db, payload.inboxItems ?? []);
  restoreAttachments(db, payload.attachments ?? []);

  // The board may have been shared with more people in the meantime.
  const audience = new Set(payload.audience);
  const hasNewPeople = audienceOf(db, boardId).some((id) => !audience.has(id));
  restoreVersions(db, payload.versions ?? [], hasNewPeople);

  const uploads = Map.groupBy(payload.entryUploads ?? [], (u) => u.entry_id);
  for (const row of payload.entries) {
    const id = row.id as string;
    const names = uploadNamesIn(row.description as string, row.preview_image as string | null);
    if (names.size === 0 && !uploads.has(id)) continue;
    const trusted = new Set((uploads.get(id) ?? []).map((u) => u.filename));
    syncEntryUploads(db, owner, id, trusted);
  }

  db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
  logActivity(db, actor, boardId, 'restored', {
    id: payload.rootId,
    type: item.type,
    title: item.title,
  });
  // Also for cards, since the sidebar counts the items in the trash.
  notifyEntry(db, item.kind === 'entry' ? payload.rootId : boardId, {
    inside: true,
    sidebar: true,
  });
  return {
    kind: item.kind,
    id: payload.rootId,
    boardId: toApiId(actor, boardId),
    title: item.title,
  };
}

export function deleteTrashItem(db: DatabaseSync, actor: Actor, trashId: string): void {
  const res = db.prepare('DELETE FROM trash WHERE id = ? AND user_id = ?').run(trashId, actor.id);
  if (Number(res.changes) === 0) {
    throw new DomainError(404, m.this_item_is_no_longer_in_the());
  }
}

export function emptyTrash(db: DatabaseSync, actor: Actor): number {
  return Number(db.prepare('DELETE FROM trash WHERE user_id = ?').run(actor.id).changes);
}

/** Removes expired items of all users. */
export function purgeExpiredTrash(db: DatabaseSync, retentionDays = TRASH_RETENTION_DAYS): number {
  return Number(
    db
      .prepare(`DELETE FROM trash WHERE deleted_at <= datetime('now', ?)`)
      .run(`-${retentionDays} days`).changes,
  );
}
