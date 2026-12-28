import type { DatabaseSync } from 'node:sqlite';
import type { EntryType, FavoriteItem } from '#lib/types.js';
import {
  toApiId,
  VISIBLE_BOARDS,
  VISIBLE_ENTRY,
  visibleBoardsParams,
  type Actor,
} from './access.js';
import { isArchived, locationOf } from './board-path.js';
import { isContainerType } from './boards.js';

export function listFavorites(db: DatabaseSync, actor: Actor): FavoriteItem[] {
  const entryRows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.id, e.type, e.title, e.url, c.board_id AS parent_board_id, c.title AS parent_col_title
       FROM favorite_entries f
       JOIN entries e ON e.id = f.entry_id
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE f.user_id = ? AND ${VISIBLE_ENTRY}
       ORDER BY e.title COLLATE NOCASE ASC`,
    )
    .all(...visibleBoardsParams(actor), actor.id) as Array<{
    id: string;
    type: EntryType;
    title: string;
    url: string | null;
    parent_board_id: string | null;
    parent_col_title: string | null;
  }>;

  const colRows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT c.id, c.title, c.board_id
       FROM favorite_columns f
       JOIN columns c ON c.id = f.column_id
       JOIN entries b ON b.id = c.board_id
       WHERE f.user_id = ? AND b.type = 'board' AND b.id IN (SELECT id FROM visible_boards)
       ORDER BY c.title COLLATE NOCASE ASC`,
    )
    .all(...visibleBoardsParams(actor), actor.id) as Array<{
    id: string;
    title: string;
    board_id: string;
  }>;

  const items: FavoriteItem[] = [];

  for (const r of entryRows) {
    if (isArchived(db, r.id)) continue;
    if (isContainerType(r.type)) {
      items.push({
        kind: r.type,
        id: toApiId(actor, r.id),
        title: r.title,
        boardId: toApiId(actor, r.id),
        location: locationOf(db, actor, r.id, null),
      });
    } else if (r.parent_board_id) {
      items.push({
        kind: r.type,
        id: r.id,
        title: r.title,
        boardId: toApiId(actor, r.parent_board_id),
        url: r.url,
        location: locationOf(db, actor, r.parent_board_id, r.parent_col_title),
      });
    }
  }

  for (const c of colRows) {
    if (isArchived(db, c.board_id)) continue;
    items.push({
      kind: 'column',
      id: c.id,
      title: c.title,
      boardId: toApiId(actor, c.board_id),
      location: locationOf(db, actor, c.board_id, c.title),
    });
  }

  const order: Record<FavoriteItem['kind'], number> = {
    board: 0,
    collection: 1,
    column: 2,
    card: 3,
    link: 4,
  };
  items.sort((a, b) => order[a.kind] - order[b.kind] || a.title.localeCompare(b.title));
  return items;
}
