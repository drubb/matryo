import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  BoardDetail,
  BoardTreeColumn,
  BoardTreeNode,
  BreadcrumbItem,
  ArchivedEntry,
  CascadeStats,
  ColumnWithEntries,
  DuplicateLinkMatch,
  EntrySummary,
  EntryType,
  FavoriteItem,
  SearchResult,
} from '#lib/types.js';
import { DEFAULT_COLUMNS, ROOT_BOARD_ID, withTransaction } from './db.js';
import { isAllowedEmbedUrl } from '#lib/types.js';
import { summarizeMarkdown } from '#lib/markdown-summary.js';
import { stripQueryParams } from '#lib/url.js';
import { DomainError } from './errors.js';
import { setEntryLabels } from './labels.js';
import { moveToTrash } from './trash.js';

export { DomainError };

interface RawEntryRow {
  id: string;
  column_id: string | null;
  type: EntryType;
  title: string;
  description: string;
  position: number;
  is_favorite?: number;
  url: string | null;
  preview_image: string | null;
  site_name: string | null;
  embed_url: string | null;
  due_date: string | null;
  archived_at: string | null;
  revision: number;
  label_ids?: string | null;
  created_at: string;
  updated_at: string;
  card_count?: number;
  board_count?: number;
}

interface RawColumnRow {
  id: string;
  board_id: string;
  title: string;
  position: number;
  is_favorite?: number;
  created_at: string;
  updated_at: string;
}

function isContainerType(type: EntryType): type is 'board' | 'collection' {
  return type === 'board' || type === 'collection';
}

function mapEntry(row: RawEntryRow): EntrySummary {
  const base: EntrySummary = {
    id: row.id,
    columnId: row.column_id,
    type: row.type,
    title: row.title,
    description: row.description,
    position: row.position,
    isFavorite: Boolean(row.is_favorite),
    dueDate: row.due_date,
    archivedAt: row.archived_at,
    labelIds: row.label_ids ? row.label_ids.split(',') : [],
    revision: Number(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.type === 'link') {
    base.url = row.url;
    base.previewImage = row.preview_image;
    base.siteName = row.site_name;
    base.embedUrl = row.embed_url;
  }
  if (isContainerType(row.type)) {
    base.cardCount = Number(row.card_count ?? 0);
    base.boardCount = Number(row.board_count ?? 0);
  }
  return base;
}

/** Selects entries with labels and direct child counts. Append WHERE / ORDER BY clauses. */
const ENTRY_SELECT = `SELECT
  e.*,
  (SELECT group_concat(el.label_id) FROM entry_labels el WHERE el.entry_id = e.id) AS label_ids,
  (SELECT COUNT(*) FROM entries child JOIN columns cc ON cc.id = child.column_id
   WHERE cc.board_id = e.id AND child.archived_at IS NULL
     AND child.type IN ('card', 'link')) AS card_count,
  (SELECT COUNT(*) FROM entries child JOIN columns cc ON cc.id = child.column_id
   WHERE cc.board_id = e.id AND child.archived_at IS NULL
     AND child.type IN ('board', 'collection')) AS board_count
FROM entries e`;

export function getEntry(db: DatabaseSync, entryId: string): EntrySummary {
  const row = db.prepare(`${ENTRY_SELECT} WHERE e.id = ?`).get(entryId) as RawEntryRow | undefined;
  if (!row) {
    throw new DomainError(404, 'Entry not found');
  }
  return mapEntry(row);
}

const COMPACT_TEXT_LENGTH = 400;

/** Shortens long text for board pages, which only ever show the first few lines. */
function compactEntry(entry: EntrySummary): EntrySummary {
  if (entry.type === 'card') {
    const summary = entry.description ? summarizeMarkdown(entry.description) : null;
    if (summary) summary.plainSnippet = summary.plainSnippet.slice(0, COMPACT_TEXT_LENGTH);
    return { ...entry, description: '', summary };
  }
  return { ...entry, description: entry.description.slice(0, COMPACT_TEXT_LENGTH) };
}

function getTemplateColumns(db: DatabaseSync, templateId: string): string[] {
  const row = db.prepare('SELECT columns_json FROM templates WHERE id = ?').get(templateId) as
    { columns_json: string } | undefined;
  if (!row) {
    throw new DomainError(404, 'Template not found');
  }
  return parseTemplateColumns(row.columns_json);
}

export function parseTemplateColumns(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    return [];
  }
}

/** Resolves the template option: null = no columns, undefined = default columns. */
function resolveNewColumns(
  db: DatabaseSync,
  templateId: string | null | undefined,
): readonly string[] {
  if (templateId === null) return [];
  return templateId === undefined ? DEFAULT_COLUMNS : getTemplateColumns(db, templateId);
}

function locationOf(db: DatabaseSync, boardId: string, columnTitle: string | null): string {
  const crumbs = getBreadcrumbs(db, boardId);
  const parts = crumbs.map((c) => c.title);
  // Collections hide their internal column
  if (columnTitle && crumbs.at(-1)?.kind !== 'collection') {
    parts.push(columnTitle);
  }
  return parts.join(' › ');
}

function reindexColumns(db: DatabaseSync, boardId: string): void {
  const cols = db
    .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC')
    .all(boardId) as Array<{ id: string }>;
  const update = db.prepare(`UPDATE columns SET position = ? WHERE id = ? AND position != ?`);
  cols.forEach((c, idx) => update.run(idx, c.id, idx));
}

function reindexEntries(db: DatabaseSync, columnId: string): void {
  const entries = db
    .prepare(
      'SELECT id FROM entries WHERE column_id = ? AND archived_at IS NULL ORDER BY position ASC, created_at ASC',
    )
    .all(columnId) as Array<{ id: string }>;
  const update = db.prepare(`UPDATE entries SET position = ? WHERE id = ? AND position != ?`);
  entries.forEach((e, idx) => update.run(idx, e.id, idx));
}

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

export function getBreadcrumbs(db: DatabaseSync, boardId: string): BreadcrumbItem[] {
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

  const items: BreadcrumbItem[] = [];
  for (const r of rows) {
    // Only show column breadcrumb when its owner is a board (collections hide their internal column)
    if (r.col_id && r.col_title && r.col_board_id && r.col_board_type !== 'collection') {
      items.push({
        id: r.col_id,
        title: r.col_title,
        kind: 'column',
        boardId: r.col_board_id,
      });
    }
    items.push({
      id: r.id,
      title: r.title,
      kind: r.type === 'collection' ? 'collection' : 'board',
    });
  }
  return items;
}

export function getBoardDetail(
  db: DatabaseSync,
  boardId: string,
  options: { compact?: boolean } = {},
): BoardDetail {
  const boardRow = db
    .prepare(`${ENTRY_SELECT} WHERE e.id = ? AND e.type IN ('board', 'collection')`)
    .get(boardId) as unknown as RawEntryRow | undefined;

  if (!boardRow) {
    throw new DomainError(404, 'Board not found');
  }

  const colRows = db
    .prepare(`SELECT * FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC`)
    .all(boardId) as unknown as RawColumnRow[];

  const entryRows = db
    .prepare(
      `${ENTRY_SELECT}
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ? AND e.archived_at IS NULL
       ORDER BY e.position ASC, e.created_at ASC`,
    )
    .all(boardId) as unknown as RawEntryRow[];
  const archived = db
    .prepare(
      `SELECT COUNT(*) AS n FROM entries e JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ? AND e.archived_at IS NOT NULL`,
    )
    .get(boardId) as { n: number };

  const byColumn = new Map<string, EntrySummary[]>();
  for (const row of entryRows) {
    if (!row.column_id) continue;
    const list = byColumn.get(row.column_id) ?? [];
    const entry = mapEntry(row);
    list.push(options.compact ? compactEntry(entry) : entry);
    byColumn.set(row.column_id, list);
  }

  const columns: ColumnWithEntries[] = colRows.map((c) => ({
    id: c.id,
    boardId: c.board_id,
    title: c.title,
    position: c.position,
    isFavorite: Boolean(c.is_favorite),
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    entries: byColumn.get(c.id) ?? [],
  }));

  return {
    board: { ...mapEntry(boardRow), type: boardRow.type === 'collection' ? 'collection' : 'board' },
    breadcrumbs: getBreadcrumbs(db, boardId),
    columns,
    archivedCount: Number(archived.n),
  };
}

export function getBoardTree(db: DatabaseSync): BoardTreeNode[] {
  const boardRows = db
    .prepare(
      `SELECT
         e.id,
         e.type,
         e.column_id AS parent_column_id,
         c.board_id AS parent_board_id,
         e.title,
         COALESCE(c.position, 0) AS col_pos,
         e.position
       FROM entries e
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE e.type IN ('board', 'collection') AND e.archived_at IS NULL
       ORDER BY col_pos ASC, e.position ASC, e.created_at ASC`,
    )
    .all() as Array<{
    id: string;
    type: 'board' | 'collection';
    parent_column_id: string | null;
    parent_board_id: string | null;
    title: string;
    col_pos: number;
    position: number;
  }>;

  const colRows = db
    .prepare(
      `SELECT c.id, c.board_id, c.title, c.position
       FROM columns c
       JOIN entries b ON b.id = c.board_id
       WHERE b.type = 'board'
       ORDER BY c.position ASC, c.created_at ASC`,
    )
    .all() as Array<{
    id: string;
    board_id: string;
    title: string;
    position: number;
  }>;

  const boardNodes = new Map<string, BoardTreeNode>();
  for (const r of boardRows) {
    boardNodes.set(r.id, {
      id: r.id,
      type: r.type,
      parentBoardId: r.parent_board_id,
      parentColumnId: r.parent_column_id,
      title: r.title,
      position: r.position,
      columns: [],
      children: [],
    });
  }

  const colNodes = new Map<string, BoardTreeColumn>();
  for (const c of colRows) {
    const colNode: BoardTreeColumn = {
      id: c.id,
      boardId: c.board_id,
      title: c.title,
      position: c.position,
      boards: [],
    };
    colNodes.set(c.id, colNode);
    const parentBoard = boardNodes.get(c.board_id);
    if (parentBoard) {
      parentBoard.columns.push(colNode);
    }
  }

  const roots: BoardTreeNode[] = [];
  for (const node of boardNodes.values()) {
    const parentBoard = node.parentBoardId ? boardNodes.get(node.parentBoardId) : undefined;
    if (parentBoard?.type === 'collection') {
      parentBoard.children.push(node);
    } else if (node.parentColumnId && colNodes.has(node.parentColumnId)) {
      colNodes.get(node.parentColumnId)!.boards.push(node);
    } else if (node.id === ROOT_BOARD_ID) {
      roots.push(node);
    }
    // Anything else sits inside an archived board and stays hidden with it.
  }
  return roots;
}

export function createColumn(db: DatabaseSync, boardId: string, title: string): ColumnWithEntries {
  return withTransaction(db, () => {
    const board = db
      .prepare(`SELECT id, type FROM entries WHERE id = ? AND type IN ('board', 'collection')`)
      .get(boardId) as { id: string; type: 'board' | 'collection' } | undefined;
    if (!board) {
      throw new DomainError(404, 'Board not found');
    }
    if (board.type === 'collection') {
      throw new DomainError(400, 'Collections do not have columns');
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

    const row = db.prepare('SELECT * FROM columns WHERE id = ?').get(id) as unknown as RawColumnRow;
    return {
      id: row.id,
      boardId: row.board_id,
      title: row.title,
      position: row.position,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      entries: [],
    };
  });
}

export function updateColumn(
  db: DatabaseSync,
  columnId: string,
  input: { title?: string; position?: number; isFavorite?: boolean },
): ColumnWithEntries {
  return withTransaction(db, () => {
    const col = db.prepare('SELECT * FROM columns WHERE id = ?').get(columnId) as
      RawColumnRow | undefined;
    if (!col) {
      throw new DomainError(404, 'Column not found');
    }

    if (input.title !== undefined) {
      db.prepare(`UPDATE columns SET title = ?, updated_at = datetime('now') WHERE id = ?`).run(
        input.title.trim(),
        columnId,
      );
    }

    if (input.isFavorite !== undefined) {
      db.prepare(
        `UPDATE columns SET is_favorite = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(input.isFavorite ? 1 : 0, columnId);
    }

    if (input.position !== undefined) {
      const siblings = db
        .prepare('SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC')
        .all(col.board_id) as Array<{ id: string }>;
      const filtered = siblings.filter((s) => s.id !== columnId);
      const targetIndex = Math.max(0, Math.min(input.position, filtered.length));
      filtered.splice(targetIndex, 0, { id: columnId });

      const updatePos = db.prepare(
        `UPDATE columns SET position = ? WHERE id = ? AND position != ?`,
      );
      filtered.forEach((s, idx) => updatePos.run(idx, s.id, idx));
    }

    const updated = db
      .prepare('SELECT * FROM columns WHERE id = ?')
      .get(columnId) as unknown as RawColumnRow;
    return {
      id: updated.id,
      boardId: updated.board_id,
      title: updated.title,
      position: updated.position,
      isFavorite: Boolean(updated.is_favorite),
      createdAt: updated.created_at,
      updatedAt: updated.updated_at,
      entries: [],
    };
  });
}

export function getColumnCascadeStats(db: DatabaseSync, columnId: string): CascadeStats {
  const exists = db.prepare('SELECT id FROM columns WHERE id = ?').get(columnId) as
    { id: string } | undefined;
  if (!exists) {
    throw new DomainError(404, 'Column not found');
  }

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
export function deleteColumn(db: DatabaseSync, columnId: string): string {
  return withTransaction(db, () => {
    const col = db
      .prepare(
        `SELECT c.title, c.position, c.board_id, b.type AS board_type
         FROM columns c
         JOIN entries b ON b.id = c.board_id
         WHERE c.id = ?`,
      )
      .get(columnId) as
      { title: string; position: number; board_id: string; board_type: EntryType } | undefined;
    if (!col) {
      throw new DomainError(404, 'Column not found');
    }
    if (col.board_type === 'collection') {
      throw new DomainError(400, 'Cannot delete a collection column');
    }
    const trashId = moveToTrash(db, {
      kind: 'column',
      id: columnId,
      type: 'column',
      title: col.title,
      location: locationOf(db, col.board_id, null),
      boardId: col.board_id,
      columnId: null,
      position: col.position,
    });
    db.prepare('DELETE FROM columns WHERE id = ?').run(columnId);
    reindexColumns(db, col.board_id);
    return trashId;
  });
}

export function createEntry(
  db: DatabaseSync,
  columnId: string,
  input: {
    type: EntryType;
    title: string;
    description?: string;
    templateId?: string | null;
    url?: string | null;
    previewImage?: string | null;
    siteName?: string | null;
    embedUrl?: string | null;
  },
): EntrySummary {
  return withTransaction(db, () => {
    const col = db.prepare('SELECT id FROM columns WHERE id = ?').get(columnId) as
      { id: string } | undefined;
    if (!col) {
      throw new DomainError(404, 'Column not found');
    }

    if (input.type === 'link' && !input.url) {
      throw new DomainError(400, 'URL is required for link entries');
    }
    if (input.type === 'link' && input.embedUrl && !isAllowedEmbedUrl(input.embedUrl)) {
      throw new DomainError(400, 'Only YouTube and Vimeo embed URLs are supported');
    }

    const maxPos = db
      .prepare(
        'SELECT COALESCE(MAX(position), -1) AS max_pos FROM entries WHERE column_id = ? AND archived_at IS NULL',
      )
      .get(columnId) as { max_pos: number };

    const id = crypto.randomUUID();
    const pos = Number(maxPos.max_pos) + 1;
    const description = input.description ?? '';

    db.prepare(
      `INSERT INTO entries (id, column_id, type, title, description, position, url, preview_image, site_name, embed_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      columnId,
      input.type,
      input.title.trim(),
      description,
      pos,
      input.type === 'link' ? (input.url ?? null) : null,
      input.type === 'link' ? (input.previewImage ?? null) : null,
      input.type === 'link' ? (input.siteName ?? null) : null,
      input.type === 'link' ? (input.embedUrl ?? null) : null,
    );

    if (input.type === 'collection') {
      // Collections store their entries in a single internal hidden column
      db.prepare(
        `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, 'Items', 0)`,
      ).run(crypto.randomUUID(), id);
    } else if (input.type === 'board') {
      const columnsToCreate = resolveNewColumns(db, input.templateId);
      if (columnsToCreate.length > 0) {
        const insertCol = db.prepare(
          `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, ?, ?)`,
        );
        columnsToCreate.forEach((title, idx) => {
          insertCol.run(crypto.randomUUID(), id, title, idx);
        });
      }
    }

    return getEntry(db, id);
  });
}

export function updateEntry(
  db: DatabaseSync,
  entryId: string,
  input: {
    title?: string;
    description?: string;
    columnId?: string;
    position?: number;
    targetBoardId?: string;
    isFavorite?: boolean;
    url?: string | null;
    previewImage?: string | null;
    siteName?: string | null;
    embedUrl?: string | null;
    dueDate?: string | null;
    labelIds?: string[];
    archived?: boolean;
    expectedRevision?: number;
  },
): EntrySummary {
  return withTransaction(db, () => {
    const entry = db.prepare('SELECT * FROM entries WHERE id = ?').get(entryId) as
      RawEntryRow | undefined;
    if (!entry) {
      throw new DomainError(404, 'Entry not found');
    }

    if (input.expectedRevision !== undefined && input.expectedRevision !== entry.revision) {
      throw new DomainError(
        409,
        'This entry was changed somewhere else in the meantime. Reload it before saving again.',
      );
    }
    if (entry.type === 'link') {
      if (input.url !== undefined && !input.url) {
        throw new DomainError(400, 'URL is required for link entries');
      }
    } else if (input.url || input.previewImage || input.siteName || input.embedUrl) {
      throw new DomainError(400, 'Only links can have a URL and preview data');
    }
    if (input.embedUrl && !isAllowedEmbedUrl(input.embedUrl)) {
      throw new DomainError(400, 'Only YouTube and Vimeo embed URLs are supported');
    }

    const content: Array<[column: keyof RawEntryRow, value: string | null | undefined]> = [
      ['title', input.title?.trim()],
      ['description', input.description],
      ['url', input.url],
      ['preview_image', input.previewImage],
      ['site_name', input.siteName],
      ['embed_url', input.embedUrl],
      ['due_date', input.dueDate],
    ];
    const changes = content.filter(
      (c): c is [keyof RawEntryRow, string | null] => c[1] !== undefined && c[1] !== entry[c[0]],
    );
    const labelsChanged =
      input.labelIds !== undefined && setEntryLabels(db, entryId, input.labelIds);
    if (changes.length > 0 || labelsChanged) {
      const assignments = changes.map(([column]) => `${column} = ?, `).join('');
      db.prepare(
        `UPDATE entries SET ${assignments}revision = revision + 1, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(...changes.map(([, value]) => value), entryId);
    }

    // Favorites and the archive are organization, not content, so they leave the revision alone.
    if (input.isFavorite !== undefined) {
      db.prepare('UPDATE entries SET is_favorite = ? WHERE id = ?').run(
        input.isFavorite ? 1 : 0,
        entryId,
      );
    }

    if (input.archived !== undefined && input.archived !== Boolean(entry.archived_at)) {
      if (entryId === ROOT_BOARD_ID) {
        throw new DomainError(400, 'The root board cannot be archived');
      }
      if (input.archived) {
        db.prepare(`UPDATE entries SET archived_at = datetime('now') WHERE id = ?`).run(entryId);
      } else {
        const last = db
          .prepare(
            `SELECT COALESCE(MAX(position), -1) AS max_pos FROM entries
             WHERE column_id = ? AND archived_at IS NULL`,
          )
          .get(entry.column_id) as { max_pos: number };
        db.prepare('UPDATE entries SET archived_at = NULL, position = ? WHERE id = ?').run(
          Number(last.max_pos) + 1,
          entryId,
        );
      }
      reindexEntries(db, entry.column_id!);
    }

    const isMoving =
      input.columnId !== undefined ||
      input.position !== undefined ||
      input.targetBoardId !== undefined;

    if (isMoving) {
      if (entryId === ROOT_BOARD_ID) {
        throw new DomainError(400, 'The root board cannot be moved');
      }
      if (input.archived ?? Boolean(entry.archived_at)) {
        throw new DomainError(400, 'Restore this entry from the archive before moving it');
      }

      let destColumnId = entry.column_id!;
      let destBoardId: string;

      if (input.targetBoardId !== undefined) {
        const targetBoard = db
          .prepare(`SELECT id FROM entries WHERE id = ? AND type IN ('board', 'collection')`)
          .get(input.targetBoardId) as { id: string } | undefined;
        if (!targetBoard) {
          throw new DomainError(404, 'Target board not found');
        }
        const firstCol = db
          .prepare(
            `SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC LIMIT 1`,
          )
          .get(targetBoard.id) as { id: string } | undefined;
        if (!firstCol) {
          throw new DomainError(400, 'Target board has no columns to drop into');
        }
        destColumnId = firstCol.id;
        destBoardId = targetBoard.id;
      } else if (input.columnId !== undefined) {
        const targetCol = db
          .prepare('SELECT id, board_id FROM columns WHERE id = ?')
          .get(input.columnId) as { id: string; board_id: string } | undefined;
        if (!targetCol) {
          throw new DomainError(404, 'Target column not found');
        }
        destColumnId = targetCol.id;
        destBoardId = targetCol.board_id;
      } else {
        const currentCol = db
          .prepare('SELECT board_id FROM columns WHERE id = ?')
          .get(destColumnId) as { board_id: string };
        destBoardId = currentCol.board_id;
      }

      // Prevent moving a board or collection into itself or any descendant
      if (isContainerType(entry.type) && isDescendantOrSelf(db, destBoardId, entryId)) {
        throw new DomainError(
          400,
          `Cannot move a ${entry.type} into itself or one of its nested items`,
        );
      }

      const oldColumnId = entry.column_id!;
      if (oldColumnId !== destColumnId) {
        db.prepare(`UPDATE entries SET column_id = ? WHERE id = ?`).run(destColumnId, entryId);
      }

      const siblings = db
        .prepare(
          'SELECT id FROM entries WHERE column_id = ? AND archived_at IS NULL ORDER BY position ASC, created_at ASC',
        )
        .all(destColumnId) as Array<{ id: string }>;

      const withoutSelf = siblings.filter((s) => s.id !== entryId);
      const targetPos =
        input.position !== undefined
          ? Math.max(0, Math.min(input.position, withoutSelf.length))
          : input.targetBoardId !== undefined
            ? 0
            : withoutSelf.length;

      withoutSelf.splice(targetPos, 0, { id: entryId });

      const updatePos = db.prepare(
        `UPDATE entries SET position = ? WHERE id = ? AND position != ?`,
      );
      withoutSelf.forEach((s, idx) => updatePos.run(idx, s.id, idx));

      if (oldColumnId !== destColumnId) {
        reindexEntries(db, oldColumnId);
      }
    }

    return getEntry(db, entryId);
  });
}

export function getEntryCascadeStats(db: DatabaseSync, entryId: string): CascadeStats {
  const exists = db.prepare('SELECT id, type FROM entries WHERE id = ?').get(entryId) as
    { id: string; type: EntryType } | undefined;
  if (!exists) {
    throw new DomainError(404, 'Entry not found');
  }
  if (!isContainerType(exists.type)) {
    return { cards: 0, boards: 0 };
  }

  const row = db
    .prepare(
      `WITH RECURSIVE descendants(id, type) AS (
         SELECT e.id, e.type
         FROM entries e
         JOIN columns c ON c.id = e.column_id
         WHERE c.board_id = ?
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
    .get(entryId) as { cards: number; boards: number };

  return { cards: Number(row.cards), boards: Number(row.boards) };
}

export function convertContainer(
  db: DatabaseSync,
  entryId: string,
  input: { targetType: 'board' | 'collection'; templateId?: string | null },
): BoardDetail {
  return withTransaction(db, () => {
    if (entryId === ROOT_BOARD_ID) {
      throw new DomainError(400, 'The root workspace board cannot be converted');
    }

    const entry = db.prepare('SELECT id, type FROM entries WHERE id = ?').get(entryId) as
      { id: string; type: EntryType } | undefined;
    if (!entry) {
      throw new DomainError(404, 'Board or collection not found');
    }
    if (!isContainerType(entry.type)) {
      throw new DomainError(400, 'Only boards and collections can be converted');
    }
    if (entry.type === input.targetType) {
      throw new DomainError(400, `Entry is already a ${input.targetType}`);
    }

    // Gather all existing direct entries in deterministic reading order BEFORE touching columns
    const existingEntries = db
      .prepare(
        `SELECT e.id
         FROM entries e
         JOIN columns c ON c.id = e.column_id
         WHERE c.board_id = ?
         ORDER BY e.archived_at IS NOT NULL, c.position ASC, c.created_at ASC,
           e.position ASC, e.created_at ASC`,
      )
      .all(entryId) as Array<{ id: string }>;

    const oldColumns = db
      .prepare('SELECT id FROM columns WHERE board_id = ?')
      .all(entryId) as Array<{ id: string }>;

    if (input.targetType === 'collection') {
      // Create new single hidden column FIRST so deleting old columns never cascades entries
      const internalColId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, 'Items', 0)`,
      ).run(internalColId, entryId);

      const moveEntry = db.prepare(
        `UPDATE entries SET column_id = ?, position = ?, updated_at = datetime('now') WHERE id = ?`,
      );
      existingEntries.forEach((e, idx) => moveEntry.run(internalColId, idx, e.id));

      const deleteOldCol = db.prepare('DELETE FROM columns WHERE id = ?');
      for (const oldCol of oldColumns) {
        deleteOldCol.run(oldCol.id);
      }

      db.prepare(
        `UPDATE entries SET type = 'collection', updated_at = datetime('now') WHERE id = ?`,
      ).run(entryId);
    } else {
      // Converting collection -> board
      const columnsToCreate = resolveNewColumns(db, input.templateId);

      if (columnsToCreate.length === 0 && existingEntries.length > 0) {
        throw new DomainError(
          400,
          'Select a template with at least one column to hold existing entries',
        );
      }

      // Insert new template columns FIRST so deleting the old hidden column never cascades entries
      const newColIds: string[] = [];
      const insertCol = db.prepare(
        `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, ?, ?)`,
      );
      columnsToCreate.forEach((title, idx) => {
        const colId = crypto.randomUUID();
        newColIds.push(colId);
        insertCol.run(colId, entryId, title, idx);
      });

      if (newColIds.length > 0) {
        const firstColId = newColIds[0];
        const moveEntry = db.prepare(
          `UPDATE entries SET column_id = ?, position = ?, updated_at = datetime('now') WHERE id = ?`,
        );
        existingEntries.forEach((e, idx) => moveEntry.run(firstColId, idx, e.id));
      }

      const deleteOldCol = db.prepare('DELETE FROM columns WHERE id = ?');
      for (const oldCol of oldColumns) {
        deleteOldCol.run(oldCol.id);
      }

      db.prepare(
        `UPDATE entries SET type = 'board', updated_at = datetime('now') WHERE id = ?`,
      ).run(entryId);
    }

    return getBoardDetail(db, entryId);
  });
}

function normalizeUrlForLookup(rawUrl: string): string {
  const stripped = stripQueryParams(rawUrl);
  try {
    const u = new URL(stripped);
    u.hash = '';
    if (u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, '');
    }
    return u.toString();
  } catch {
    return stripped;
  }
}

export function findLinksByUrl(db: DatabaseSync, rawUrl: string): DuplicateLinkMatch[] {
  const targetNorm = normalizeUrlForLookup(rawUrl);
  const rows = db
    .prepare(
      `SELECT e.id, e.title, e.url, c.board_id, c.title AS col_title
       FROM entries e
       JOIN columns c ON c.id = e.column_id
       WHERE e.type = 'link' AND e.url IS NOT NULL`,
    )
    .all() as Array<{
    id: string;
    title: string;
    url: string;
    board_id: string;
    col_title: string;
  }>;

  const matches: DuplicateLinkMatch[] = [];
  for (const r of rows) {
    if (r.url === rawUrl || normalizeUrlForLookup(r.url) === targetNorm) {
      matches.push({
        id: r.id,
        title: r.title,
        url: r.url,
        boardId: r.board_id,
        location: locationOf(db, r.board_id, r.col_title),
      });
    }
  }
  return matches;
}

/** True if the entry or any board or collection around it is archived. */
function isArchived(db: DatabaseSync, entryId: string): boolean {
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

export function listArchivedEntries(db: DatabaseSync, boardId: string): ArchivedEntry[] {
  const rows = db
    .prepare(
      `SELECT e.id, e.type, e.title, e.archived_at
       FROM entries e JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ? AND e.archived_at IS NOT NULL
       ORDER BY e.archived_at DESC, e.title COLLATE NOCASE ASC`,
    )
    .all(boardId) as Array<{ id: string; type: EntryType; title: string; archived_at: string }>;
  return rows.map((r) => ({ id: r.id, type: r.type, title: r.title, archivedAt: r.archived_at }));
}

export function listFavorites(db: DatabaseSync): FavoriteItem[] {
  const entryRows = db
    .prepare(
      `SELECT e.id, e.type, e.title, e.url, c.board_id AS parent_board_id, c.title AS parent_col_title
       FROM entries e
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE e.is_favorite = 1
       ORDER BY e.title COLLATE NOCASE ASC`,
    )
    .all() as Array<{
    id: string;
    type: EntryType;
    title: string;
    url: string | null;
    parent_board_id: string | null;
    parent_col_title: string | null;
  }>;

  const colRows = db
    .prepare(
      `SELECT c.id, c.title, c.board_id
       FROM columns c
       JOIN entries b ON b.id = c.board_id
       WHERE c.is_favorite = 1 AND b.type = 'board'
       ORDER BY c.title COLLATE NOCASE ASC`,
    )
    .all() as Array<{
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
        id: r.id,
        title: r.title,
        boardId: r.id,
        location: locationOf(db, r.id, null),
      });
    } else if (r.parent_board_id) {
      items.push({
        kind: r.type,
        id: r.id,
        title: r.title,
        boardId: r.parent_board_id,
        url: r.url,
        location: locationOf(db, r.parent_board_id, r.parent_col_title),
      });
    }
  }

  for (const c of colRows) {
    if (isArchived(db, c.board_id)) continue;
    items.push({
      kind: 'column',
      id: c.id,
      title: c.title,
      boardId: c.board_id,
      location: locationOf(db, c.board_id, c.title),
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

export function searchEntries(db: DatabaseSync, rawQuery: string, limit = 30): SearchResult[] {
  const tokens = (rawQuery.match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 8);
  if (tokens.length === 0) return [];
  const ftsQuery = tokens.map((t) => `"${t}"*`).join(' ');
  const clampedLimit = Math.max(1, Math.min(limit, 100));

  const rows = db
    .prepare(
      `SELECT
         e.id,
         e.type,
         e.title,
         e.description,
         e.url,
         e.site_name,
         c.board_id AS parent_board_id,
         c.title AS parent_col_title,
         bm25(entries_fts, 10.0, 2.0, 1.0, 1.0) AS rank
       FROM entries_fts
       JOIN entry_search_docs d ON d.docid = entries_fts.rowid
       JOIN entries e ON e.id = d.entry_id
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE entries_fts MATCH ?
       ORDER BY rank ASC, e.title COLLATE NOCASE ASC
       LIMIT ?`,
    )
    .all(ftsQuery, clampedLimit) as Array<{
    id: string;
    type: EntryType;
    title: string;
    description: string;
    url: string | null;
    site_name: string | null;
    parent_board_id: string | null;
    parent_col_title: string | null;
  }>;

  const firstLower = tokens[0].toLowerCase();
  const buildSnippet = (row: (typeof rows)[number]): string => {
    const cleanDesc = row.description
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const source = cleanDesc || row.url || row.site_name || '';
    if (!source) return '';
    const idx = source.toLowerCase().indexOf(firstLower);
    if (idx === -1 || source.length <= 100) {
      return source.slice(0, 100) + (source.length > 100 ? '…' : '');
    }
    const start = Math.max(0, idx - 32);
    const end = Math.min(source.length, idx + 68);
    return `${start > 0 ? '…' : ''}${source.slice(start, end).trim()}${end < source.length ? '…' : ''}`;
  };

  const results: SearchResult[] = [];
  for (const r of rows) {
    if (isContainerType(r.type)) {
      results.push({
        id: r.id,
        type: r.type,
        title: r.title,
        snippet: buildSnippet(r),
        boardId: r.id,
        location: locationOf(db, r.id, null),
        archived: isArchived(db, r.id),
      });
    } else if (r.parent_board_id) {
      results.push({
        id: r.id,
        type: r.type,
        title: r.title,
        snippet: buildSnippet(r),
        boardId: r.parent_board_id,
        url: r.url,
        location: locationOf(db, r.parent_board_id, r.parent_col_title),
        archived: isArchived(db, r.id),
      });
    }
  }
  return results;
}

/** Moves an entry and everything nested in it to the trash. Returns the trash item ID. */
export function deleteEntry(db: DatabaseSync, entryId: string): string {
  return withTransaction(db, () => {
    if (entryId === ROOT_BOARD_ID) {
      throw new DomainError(400, 'The root board cannot be deleted');
    }
    const entry = db
      .prepare(
        `SELECT e.type, e.title, e.position, e.column_id, c.board_id, c.title AS column_title
         FROM entries e JOIN columns c ON c.id = e.column_id
         WHERE e.id = ?`,
      )
      .get(entryId) as
      | {
          type: EntryType;
          title: string;
          position: number;
          column_id: string;
          board_id: string;
          column_title: string;
        }
      | undefined;
    if (!entry) {
      throw new DomainError(404, 'Entry not found');
    }
    const trashId = moveToTrash(db, {
      kind: 'entry',
      id: entryId,
      type: entry.type,
      title: entry.title,
      location: locationOf(db, entry.board_id, entry.column_title),
      boardId: entry.board_id,
      columnId: entry.column_id,
      position: entry.position,
    });
    db.prepare('DELETE FROM entries WHERE id = ?').run(entryId);
    reindexEntries(db, entry.column_id);
    return trashId;
  });
}
