import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CascadeStats, ColumnWithEntries, EntrySummary, EntryType } from '#lib/types.js';
import { ownerOf, requireColumn, requireEntry, toApiId, type Actor } from './access.js';
import { logActivity } from './activity.js';
import { locationOf } from './board-path.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry, notifyUser } from './events.js';
import { notifyReminders } from './inbox.js';
import { moveToTrash } from './trash.js';

export interface RawColumnRow {
  id: string;
  board_id: string;
  title: string;
  position: number;
  marks_done: number;
  is_favorite: number;
  created_at: string;
  updated_at: string;
}

export const COLUMN_SELECT = `SELECT
  c.*,
  EXISTS (SELECT 1 FROM favorite_columns f WHERE f.user_id = ? AND f.column_id = c.id) AS is_favorite
FROM columns c`;

export function mapColumn(
  actor: Actor,
  row: RawColumnRow,
  entries: EntrySummary[] = [],
): ColumnWithEntries {
  return {
    id: row.id,
    boardId: toApiId(actor, row.board_id),
    title: row.title,
    position: row.position,
    marksDone: Boolean(row.marks_done),
    isFavorite: Boolean(row.is_favorite),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    entries,
  };
}

function readColumn(db: DatabaseSync, actor: Actor, id: string): ColumnWithEntries {
  const row = db
    .prepare(`${COLUMN_SELECT} WHERE c.id = ?`)
    .get(actor.id, id) as unknown as RawColumnRow;
  return mapColumn(actor, row);
}

/** Whether entries become done when they arrive in a column. */
export function isDoneColumn(db: DatabaseSync, columnId: string): boolean {
  const row = db.prepare('SELECT marks_done FROM columns WHERE id = ?').get(columnId) as {
    marks_done: number;
  };
  return Boolean(row.marks_done);
}

function reindexColumns(db: DatabaseSync, boardId: string): void {
  const cols = db
    .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC')
    .all(boardId) as Array<{ id: string }>;
  const update = db.prepare(`UPDATE columns SET position = ? WHERE id = ? AND position != ?`);
  cols.forEach((c, idx) => update.run(idx, c.id, idx));
}

export function createColumn(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  title: string,
): ColumnWithEntries {
  return withTransaction(db, () => {
    const boardId = requireEntry(db, actor, apiBoardId, 'editor', m.board_not_found());
    const board = db
      .prepare(`SELECT id, type FROM entries WHERE id = ? AND type IN ('board', 'collection')`)
      .get(boardId) as { id: string; type: 'board' | 'collection' } | undefined;
    if (!board) {
      throw new DomainError(404, m.board_not_found());
    }
    if (board.type === 'collection') {
      throw new DomainError(400, m.collections_do_not_have_columns());
    }

    const maxPos = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS max_pos FROM columns WHERE board_id = ?')
      .get(boardId) as { max_pos: number };

    const id = crypto.randomUUID();
    const pos = Number(maxPos.max_pos) + 1;
    db.prepare(`INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, ?, ?)`).run(
      id,
      boardId,
      title.trim(),
      pos,
    );
    logActivity(db, actor, boardId, 'created', { id, type: 'column', title: title.trim() });
    notifyEntry(db, boardId);

    return readColumn(db, actor, id);
  });
}

export function updateColumn(
  db: DatabaseSync,
  actor: Actor,
  columnId: string,
  input: {
    title?: string;
    position?: number;
    isFavorite?: boolean;
    marksDone?: boolean;
    completeEntries?: boolean;
  },
): ColumnWithEntries {
  return withTransaction(db, () => {
    // Favorites are personal, so everyone who sees the column can set them.
    const changesColumn =
      input.title !== undefined || input.position !== undefined || input.marksDone !== undefined;
    const boardId = requireColumn(db, actor, columnId, changesColumn ? 'editor' : 'viewer');

    const { title: oldTitle } = db
      .prepare('SELECT title FROM columns WHERE id = ?')
      .get(columnId) as { title: string };

    if (input.title !== undefined) {
      db.prepare(`UPDATE columns SET title = ?, updated_at = datetime('now') WHERE id = ?`).run(
        input.title.trim(),
        columnId,
      );
    }

    if (input.marksDone !== undefined) {
      const { type } = db.prepare('SELECT type FROM entries WHERE id = ?').get(boardId) as {
        type: EntryType;
      };
      if (type === 'collection') throw new DomainError(400, m.collections_do_not_have_columns());
      db.prepare(
        `UPDATE columns SET marks_done = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(Number(input.marksDone), columnId);
      if (input.marksDone && input.completeEntries) completeEntries(db, actor, boardId, columnId);
    }

    if (input.isFavorite !== undefined) {
      db.prepare(
        input.isFavorite
          ? 'INSERT OR IGNORE INTO favorite_columns (user_id, column_id) VALUES (?, ?)'
          : 'DELETE FROM favorite_columns WHERE user_id = ? AND column_id = ?',
      ).run(actor.id, columnId);
    }

    if (input.position !== undefined) {
      const siblings = db
        .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC')
        .all(boardId) as Array<{ id: string }>;
      const filtered = siblings.filter((s) => s.id !== columnId);
      const targetIndex = Math.max(0, Math.min(input.position, filtered.length));
      filtered.splice(targetIndex, 0, { id: columnId });

      const updatePos = db.prepare(
        `UPDATE columns SET position = ? WHERE id = ? AND position != ?`,
      );
      filtered.forEach((s, idx) => updatePos.run(idx, s.id, idx));
    }

    if (changesColumn) notifyEntry(db, boardId);
    else notifyUser(actor.id, [boardId]);
    const column = readColumn(db, actor, columnId);
    if (column.title !== oldTitle) {
      const subject = { id: columnId, type: 'column', title: column.title } as const;
      logActivity(db, actor, boardId, 'renamed', subject, { from: oldTitle });
    }
    return column;
  });
}

/** Marks everything in a column as done, apart from archived entries. */
function completeEntries(db: DatabaseSync, actor: Actor, boardId: string, columnId: string): void {
  const changed = db
    .prepare(
      `UPDATE entries SET done_at = datetime('now'), revision = revision + 1,
         updated_at = datetime('now')
       WHERE column_id = ? AND done_at IS NULL AND archived_at IS NULL RETURNING id`,
    )
    .all(columnId) as Array<{ id: string }>;
  if (changed.length === 0) return;
  for (const { id } of changed) {
    notifyReminders(db, id);
    // Boards may be open for people who cannot see the one around them
    notifyEntry(db, id);
  }
  const { title } = db.prepare('SELECT title FROM columns WHERE id = ?').get(columnId) as {
    title: string;
  };
  logActivity(db, actor, boardId, 'completed', { id: columnId, type: 'column', title });
}

export function getColumnCascadeStats(
  db: DatabaseSync,
  actor: Actor,
  columnId: string,
): CascadeStats {
  requireColumn(db, actor, columnId, 'viewer');

  const row = db
    .prepare(
      `WITH RECURSIVE descendants(id, type) AS (
         SELECT id, type FROM entries WHERE column_id = ?
         UNION
         SELECT e.id, e.type
         FROM descendants d
         JOIN columns c ON c.board_id = d.id
         JOIN entries e ON e.column_id = c.id
       )
       SELECT
         COALESCE(SUM(CASE WHEN type IN ('card', 'link') THEN 1 ELSE 0 END), 0) AS cards,
         COALESCE(SUM(CASE WHEN type IN ('board', 'collection') THEN 1 ELSE 0 END), 0) AS boards
       FROM descendants`,
    )
    .get(columnId) as { cards: number; boards: number };

  return { cards: Number(row.cards), boards: Number(row.boards) };
}

/** Moves a column and everything in it to the trash. Returns the trash item ID. */
export function deleteColumn(db: DatabaseSync, actor: Actor, columnId: string): string {
  return withTransaction(db, () => {
    requireColumn(db, actor, columnId, 'editor');
    const col = db
      .prepare(
        `SELECT c.title, c.position, c.board_id, b.type AS board_type
         FROM columns c
         JOIN entries b ON b.id = c.board_id
         WHERE c.id = ?`,
      )
      .get(columnId) as {
      title: string;
      position: number;
      board_id: string;
      board_type: EntryType;
    };
    if (col.board_type === 'collection') {
      throw new DomainError(400, m.cannot_delete_a_collection_column());
    }
    const owner = ownerOf(db, col.board_id)!;
    const trashId = moveToTrash(db, owner.id, actor.id, {
      kind: 'column',
      id: columnId,
      type: 'column',
      title: col.title,
      location: locationOf(db, owner, col.board_id, null),
      boardId: col.board_id,
      columnId: null,
      position: col.position,
    });
    const subject = { id: columnId, type: 'column', title: col.title } as const;
    logActivity(db, actor, col.board_id, 'deleted', subject);
    notifyEntry(db, col.board_id, { inside: true });
    db.prepare('DELETE FROM columns WHERE id = ?').run(columnId);
    reindexColumns(db, col.board_id);
    return trashId;
  });
}
