import type { DatabaseSync } from 'node:sqlite';
import type { EntryType, Person, WorkItem } from '#lib/types.js';
import {
  audienceOf,
  toApiId,
  VISIBLE_BOARDS,
  VISIBLE_ENTRY,
  visibleBoardsParams,
  type Actor,
} from './access.js';
import { isArchived, locationOf } from './board-path.js';

interface RawWorkRow {
  id: string;
  type: EntryType;
  title: string;
  due_date: string | null;
  is_done: number;
  column_id: string | null;
  board_id: string | null;
  column_title: string | null;
  parent_visible: number | null;
  is_assigned: number;
  labels_json: string;
  assignees_json: string;
  comment_count: number;
  attachment_count: number;
}

/**
 * Lists everything with a due date on boards the user can see, and what is assigned to them
 * without one. What is overdue or due today depends on the time zone, so the browser decides that.
 * Entries that are done are left out unless asked for.
 */
export function listWork(
  db: DatabaseSync,
  actor: Actor,
  options: { includeDone?: boolean } = {},
): WorkItem[] {
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.id, e.type, e.title, e.due_date, e.done_at IS NOT NULL AS is_done, e.column_id,
         c.board_id, c.title AS column_title,
         c.board_id IN (SELECT id FROM visible_boards) AS parent_visible,
         mine.user_id IS NOT NULL AS is_assigned,
         (SELECT json_group_array(
            json_object('id', l.id, 'name', l.name, 'color', l.color)
            ORDER BY l.name COLLATE NOCASE)
          FROM entry_labels el JOIN labels l ON l.id = el.label_id
          WHERE el.entry_id = e.id) AS labels_json,
         (SELECT json_group_array(
            json_object('id', u.id, 'username', u.username, 'displayName', u.display_name)
            ORDER BY u.username_key)
          FROM entry_assignees a JOIN users u ON u.id = a.user_id
          WHERE a.entry_id = e.id) AS assignees_json,
         (SELECT COUNT(*) FROM comments co WHERE co.entry_id = e.id) AS comment_count,
         (SELECT COUNT(*) FROM attachments at
          WHERE at.entry_id = e.id AND at.deleted_at IS NULL) AS attachment_count
       FROM entries e
       LEFT JOIN columns c ON c.id = e.column_id
       LEFT JOIN entry_assignees mine ON mine.entry_id = e.id AND mine.user_id = ?
       WHERE (e.due_date IS NOT NULL OR mine.user_id IS NOT NULL)
         ${options.includeDone ? '' : 'AND e.done_at IS NULL'}
         AND e.archived_at IS NULL AND ${VISIBLE_ENTRY}
       ORDER BY e.due_date ASC, e.title COLLATE NOCASE ASC, e.id ASC`,
    )
    .all(...visibleBoardsParams(actor), actor.id) as unknown as RawWorkRow[];

  // Many entries share a board, so each board and column is only looked up once.
  const archived = remember((id) => isArchived(db, id));
  const shared = remember((id) => audienceOf(db, id).length > 1);
  const columns = new Map(rows.map((row) => [row.column_id, row]));
  const location = remember((columnId) => {
    const { board_id, column_title } = columns.get(columnId)!;
    return locationOf(db, actor, board_id!, column_title);
  });
  const items: WorkItem[] = [];
  for (const row of rows) {
    if (row.board_id && archived(row.board_id)) continue;
    const isContainer = row.type === 'board' || row.type === 'collection';
    items.push({
      id: toApiId(actor, row.id),
      type: row.type,
      title: row.title,
      boardId: toApiId(actor, isContainer ? row.id : row.board_id!),
      // Someone who sees a shared board from the inside must not learn what is around it.
      location: row.parent_visible ? location(row.column_id!) : null,
      dueDate: row.due_date,
      isDone: Boolean(row.is_done),
      labels: JSON.parse(row.labels_json) as WorkItem['labels'],
      assignees: JSON.parse(row.assignees_json) as Person[],
      commentCount: Number(row.comment_count),
      attachmentCount: Number(row.attachment_count),
      isShared: shared(isContainer ? row.id : row.board_id!),
      isAssigned: Boolean(row.is_assigned),
    });
  }
  return items;
}

function remember<T>(read: (id: string) => T): (id: string) => T {
  const known = new Map<string, T>();
  return (id) => {
    if (!known.has(id)) known.set(id, read(id));
    return known.get(id)!;
  };
}
