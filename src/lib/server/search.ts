import type { DatabaseSync } from 'node:sqlite';
import type { EntryType, SearchFilters, SearchResult } from '#lib/types.js';
import {
  toApiId,
  VISIBLE_BOARDS,
  VISIBLE_ENTRY,
  visibleBoardsParams,
  type Actor,
} from './access.js';
import { isArchived, locationOf } from './board-path.js';
import { isContainerType } from './boards.js';

interface Hit {
  id: string;
  type: EntryType;
  title: string;
  description: string;
  url: string | null;
  site_name: string | null;
  due_date: string | null;
  is_done: number;
  parent_board_id: string | null;
  parent_col_title: string | null;
}

const SNIPPET_LENGTH = 100;
/** Marks a match in the text of comments. It cannot be part of a search term. */
const MATCH = '\u0001';

/**
 * Finds entries by words in their title, text, address, or comments, and by filters. Without a
 * search term, the filters alone decide. Returns nothing if there is neither.
 */
export function searchEntries(
  db: DatabaseSync,
  actor: Actor,
  rawQuery: string,
  filters: SearchFilters = {},
  limit = 30,
): SearchResult[] {
  const tokens = (rawQuery.match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 8);
  const conditions: string[] = [];
  const params: string[] = [];
  if (filters.type) {
    conditions.push('e.type = ?');
    params.push(filters.type);
  }
  if (filters.labels?.length) {
    // By name, since everyone has their own labels and shared boards carry those of their owner.
    conditions.push(
      `EXISTS (SELECT 1 FROM entry_labels el JOIN labels l ON l.id = el.label_id
         WHERE el.entry_id = e.id
           AND l.name COLLATE NOCASE IN (${filters.labels.map(() => '?').join(', ')}))`,
    );
    params.push(...filters.labels);
  }
  if (filters.due === 'none') conditions.push('e.due_date IS NULL');
  if (filters.dueFrom) {
    conditions.push('e.due_date >= ?');
    params.push(filters.dueFrom);
  }
  if (filters.dueTo) {
    conditions.push('e.due_date <= ?');
    params.push(filters.dueTo);
  }
  if (filters.done !== undefined) {
    conditions.push(`e.done_at IS ${filters.done ? 'NOT NULL' : 'NULL'}`);
  }
  const hasTerm = rawQuery.trim() !== '';
  if (hasTerm ? tokens.length === 0 : conditions.length === 0) return [];

  const ftsQuery = tokens.map((t) => `"${t}"*`).join(' ');
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.id, e.type, e.title, e.description, e.url, e.site_name, e.due_date,
         e.done_at IS NOT NULL AS is_done,
         c.board_id AS parent_board_id, c.title AS parent_col_title
       FROM ${
         hasTerm
           ? `entries_fts
              JOIN entry_search_docs d ON d.docid = entries_fts.rowid
              JOIN entries e ON e.id = d.entry_id`
           : 'entries e'
       }
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE ${[...(hasTerm ? ['entries_fts MATCH ?'] : []), VISIBLE_ENTRY, ...conditions].join(' AND ')}
       ORDER BY ${
         hasTerm ? 'bm25(entries_fts, 10.0, 2.0, 1.0, 1.0, 1.0)' : 'e.due_date IS NULL, e.due_date'
       }, e.title COLLATE NOCASE, e.id
       LIMIT ?`,
    )
    .all(
      ...visibleBoardsParams(actor),
      ...(hasTerm ? [ftsQuery] : []),
      ...params,
      Math.max(1, Math.min(limit, 100)),
    ) as unknown as Hit[];

  const findInComments = db.prepare(
    `SELECT snippet(entries_fts, 4, ?, '', '…', 16) AS text FROM entries_fts
     WHERE entries_fts MATCH ? AND rowid = (SELECT docid FROM entry_search_docs WHERE entry_id = ?)`,
  );
  const results: SearchResult[] = [];
  for (const row of rows) {
    const isContainer = isContainerType(row.type);
    if (!isContainer && !row.parent_board_id) continue;
    const boardId = isContainer ? row.id : row.parent_board_id!;
    let comment = '';
    if (hasTerm && !containsAll(row, tokens)) {
      const { text } = findInComments.get(MATCH, ftsQuery, row.id) as { text: string };
      if (text.includes(MATCH)) comment = text.replaceAll(MATCH, '').replace(/\s+/g, ' ').trim();
    }
    results.push({
      id: toApiId(actor, row.id),
      type: row.type,
      title: row.title,
      snippet: comment || textSnippet(row, tokens[0]?.toLowerCase() ?? ''),
      isComment: comment !== '',
      boardId: toApiId(actor, boardId),
      ...(isContainer ? {} : { url: row.url }),
      location: locationOf(db, actor, boardId, isContainer ? null : row.parent_col_title),
      dueDate: row.due_date,
      isDone: Boolean(row.is_done),
      archived: isArchived(db, row.id),
    });
  }
  return results;
}

function containsAll(row: Hit, tokens: string[]): boolean {
  const text = [row.title, row.description, row.url, row.site_name].join('\n').toLowerCase();
  return tokens.every((token) => text.includes(token.toLowerCase()));
}

function textSnippet(row: Hit, firstToken: string): string {
  const description = row.description
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const source = description || row.url || row.site_name || '';
  const idx = firstToken ? source.toLowerCase().indexOf(firstToken) : -1;
  if (idx === -1 || source.length <= SNIPPET_LENGTH) {
    return source.slice(0, SNIPPET_LENGTH) + (source.length > SNIPPET_LENGTH ? '…' : '');
  }
  const start = Math.max(0, idx - 32);
  const end = Math.min(source.length, idx + 68);
  return `${start > 0 ? '…' : ''}${source.slice(start, end).trim()}${end < source.length ? '…' : ''}`;
}
