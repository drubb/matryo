import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { EntryType, TrashItem } from '#lib/types.js';
import { ROOT_BOARD_ID, withTransaction } from './db.js';
import { DomainError } from './errors.js';

export const TRASH_RETENTION_DAYS = 30;

type Row = Record<string, SQLInputValue>;

interface TrashPayload {
  /** ID of the deleted entry or column itself. */
  rootId: string;
  entries: Row[];
  columns: Row[];
  entryLabels: Array<{ entry_id: string; label_id: string }>;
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
}

function collectSubtree(db: DatabaseSync, kind: 'entry' | 'column', id: string): TrashPayload {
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
  return { rootId: id, entries, columns, entryLabels };
}

/** Stores a restorable copy of an entry or column subtree. Call inside the deleting transaction. */
export function moveToTrash(
  db: DatabaseSync,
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
  const payload = collectSubtree(db, item.kind, item.id);
  const trashId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO trash (id, kind, type, title, location, origin_board_id, origin_column_id,
       origin_position, item_count, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    trashId,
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

export function listTrash(db: DatabaseSync): TrashItem[] {
  const rows = db
    .prepare(
      `SELECT id, kind, type, title, location, item_count, deleted_at
       FROM trash ORDER BY deleted_at DESC, rowid DESC`,
    )
    .all() as unknown as RawTrashRow[];
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: r.title,
    location: r.location,
    itemCount: Number(r.item_count),
    deletedAt: r.deleted_at,
  }));
}

export function countTrash(db: DatabaseSync): number {
  return Number((db.prepare('SELECT COUNT(*) AS n FROM trash').get() as { n: number }).n);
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

/**
 * Restores a trashed item to its original place, falling back to the original board's
 * first column and then to Home when the original location no longer exists.
 */
export function restoreFromTrash(
  db: DatabaseSync,
  trashId: string,
): { kind: 'entry' | 'column'; id: string; boardId: string; title: string } {
  return withTransaction(db, () => {
    const item = db.prepare('SELECT * FROM trash WHERE id = ?').get(trashId) as
      RawTrashRow | undefined;
    if (!item) throw new DomainError(404, 'This item is no longer in the trash');
    const payload = JSON.parse(item.payload_json) as TrashPayload;

    const entryExists = db.prepare('SELECT 1 AS hit FROM entries WHERE id = ?');
    const columnExists = db.prepare('SELECT 1 AS hit FROM columns WHERE id = ?');
    if (
      payload.entries.some((e) => entryExists.get(e.id)) ||
      payload.columns.some((c) => columnExists.get(c.id))
    ) {
      throw new DomainError(409, `"${item.title}" already exists in the workspace`);
    }

    // Entries and columns reference each other, so check foreign keys at commit instead.
    db.exec('PRAGMA defer_foreign_keys = ON;');

    let boardId: string;
    if (item.kind === 'column') {
      const originIsBoard = db
        .prepare(`SELECT 1 AS hit FROM entries WHERE id = ? AND type = 'board'`)
        .get(item.origin_board_id);
      boardId = originIsBoard ? item.origin_board_id : ROOT_BOARD_ID;
      const column = payload.columns.find((c) => c.id === payload.rootId)!;
      column.board_id = boardId;
      db.prepare(
        'UPDATE columns SET position = position + 1 WHERE board_id = ? AND position >= ?',
      ).run(boardId, item.origin_position);
      column.position = item.origin_position;
    } else {
      const originColumn = item.origin_column_id && columnExists.get(item.origin_column_id);
      const columnId = originColumn
        ? item.origin_column_id
        : (firstColumnOf(db, item.origin_board_id) ?? firstColumnOf(db, ROOT_BOARD_ID));
      if (!columnId) {
        throw new DomainError(400, 'Add a column to Home before restoring this item');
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

    for (const row of payload.columns) insertRow(db, 'columns', row);
    for (const row of payload.entries) insertRow(db, 'entries', row);
    const insertLabel = db.prepare(
      `INSERT OR IGNORE INTO entry_labels (entry_id, label_id)
       SELECT ?, id FROM labels WHERE id = ?`,
    );
    for (const l of payload.entryLabels) insertLabel.run(l.entry_id, l.label_id);

    db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
    return { kind: item.kind, id: payload.rootId, boardId, title: item.title };
  });
}

export function deleteTrashItem(db: DatabaseSync, trashId: string): void {
  const res = db.prepare('DELETE FROM trash WHERE id = ?').run(trashId);
  if (Number(res.changes) === 0) {
    throw new DomainError(404, 'This item is no longer in the trash');
  }
}

export function emptyTrash(db: DatabaseSync): number {
  return Number(db.prepare('DELETE FROM trash').run().changes);
}

export function purgeExpiredTrash(db: DatabaseSync, retentionDays = TRASH_RETENTION_DAYS): number {
  return Number(
    db
      .prepare(`DELETE FROM trash WHERE deleted_at <= datetime('now', ?)`)
      .run(`-${retentionDays} days`).changes,
  );
}
