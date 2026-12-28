// Where boards and entries are: the boards around them, and whether one of those is archived.
import type { DatabaseSync } from 'node:sqlite';
import type { BreadcrumbItem } from '#lib/types.js';
import { entryPointIds, toApiId, type Actor } from './access.js';

const MAX_BREADCRUMB_DEPTH = 1000;

export function isDescendantOrSelf(
  db: DatabaseSync,
  targetBoardId: string,
  entryId: string,
): boolean {
  // Use UNION (deduplicating visited rows) with no depth cap so arbitrarily deep
  // trees are checked completely while cycles still terminate safely.
  const row = db
    .prepare(
      `WITH RECURSIVE ancestors(id, column_id) AS (
         SELECT id, column_id FROM entries WHERE id = ?
         UNION
         SELECT e.id, e.column_id
         FROM ancestors a
         JOIN columns c ON c.id = a.column_id
         JOIN entries e ON e.id = c.board_id
       )
       SELECT 1 AS hit FROM ancestors WHERE id = ? LIMIT 1`,
    )
    .get(targetBoardId, entryId) as { hit: number } | undefined;
  return Boolean(row);
}

/** Lists the boards around a board (database ID), starting at the highest one the user can see. */
export function getBreadcrumbs(db: DatabaseSync, actor: Actor, boardId: string): BreadcrumbItem[] {
  return readPath(db, boardId, entryPointIds(db, actor), (id) => toApiId(actor, id));
}

/** Lists the boards around a board, starting at the highest one of `entryPoints`. */
export function readPath(
  db: DatabaseSync,
  boardId: string,
  entryPoints: ReadonlySet<string>,
  toId: (id: string) => string = (id) => id,
): BreadcrumbItem[] {
  const rows = db
    .prepare(
      `WITH RECURSIVE ancestors(id, type, column_id, title, col_id, col_title, col_board_id, col_board_type, depth) AS (
         SELECT
           e.id, e.type, e.column_id, e.title,
           c.id, c.title, c.board_id, cb.type,
           0
         FROM entries e
         LEFT JOIN columns c ON c.id = e.column_id
         LEFT JOIN entries cb ON cb.id = c.board_id
         WHERE e.id = ?
         UNION ALL
         SELECT
           parent.id, parent.type, parent.column_id, parent.title,
           pc.id, pc.title, pc.board_id, pcb.type,
           a.depth + 1
         FROM ancestors a
         JOIN entries parent ON parent.id = a.col_board_id
         LEFT JOIN columns pc ON pc.id = parent.column_id
         LEFT JOIN entries pcb ON pcb.id = pc.board_id
         WHERE a.depth < ${MAX_BREADCRUMB_DEPTH}
       )
       SELECT id, type, title, col_id, col_title, col_board_id, col_board_type
       FROM ancestors
       ORDER BY depth DESC`,
    )
    .all(boardId) as Array<{
    id: string;
    type: 'board' | 'collection';
    title: string;
    col_id: string | null;
    col_title: string | null;
    col_board_id: string | null;
    col_board_type: 'board' | 'collection' | null;
  }>;

  const start = rows.findIndex((r) => entryPoints.has(r.id));
  if (start === -1) return [];

  const items: BreadcrumbItem[] = [];
  for (const [index, r] of rows.slice(start).entries()) {
    // Only show column breadcrumb when its owner is a board (collections hide their internal column)
    if (
      index > 0 &&
      r.col_id &&
      r.col_title &&
      r.col_board_id &&
      r.col_board_type !== 'collection'
    ) {
      items.push({
        id: r.col_id,
        title: r.col_title,
        kind: 'column',
        boardId: toId(r.col_board_id),
      });
    }
    items.push({
      id: toId(r.id),
      title: r.title,
      kind: r.type === 'collection' ? 'collection' : 'board',
    });
  }
  return items;
}

/** Titles of the boards around a column, as far as the user can see them, and of the column. */
export function locationOf(
  db: DatabaseSync,
  actor: Actor,
  boardId: string,
  columnTitle: string | null,
): string {
  const crumbs = getBreadcrumbs(db, actor, boardId);
  const parts = crumbs.map((c) => c.title);
  // Collections hide their internal column
  if (columnTitle && crumbs.at(-1)?.kind !== 'collection') {
    parts.push(columnTitle);
  }
  return parts.join(' › ');
}

/** True if the entry or any board or collection around it is archived. */
export function isArchived(db: DatabaseSync, entryId: string): boolean {
  const row = db
    .prepare(
      `WITH RECURSIVE chain(id, archived_at, column_id) AS (
         SELECT id, archived_at, column_id FROM entries WHERE id = ?
         UNION
         SELECT p.id, p.archived_at, p.column_id
         FROM chain JOIN columns c ON c.id = chain.column_id JOIN entries p ON p.id = c.board_id
       )
       SELECT 1 AS hit FROM chain WHERE archived_at IS NOT NULL LIMIT 1`,
    )
    .get(entryId);
  return row !== undefined;
}
