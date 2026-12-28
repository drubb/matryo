import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  BoardAccess,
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
  MemberRole,
  Person,
} from '#lib/types.js';
import {
  accessTo,
  audienceOf,
  canManage,
  entryPointIds,
  isPublic,
  ownerIdOf,
  ownerOf,
  requireColumn,
  requireEntry,
  requireManage,
  ROOT_BOARD_ID,
  toApiId,
  VISIBLE_BOARDS,
  VISIBLE_ENTRY,
  visibleBoardsParams,
  type Actor,
} from './access.js';
import { clearActivity, logActivity } from './activity.js';
import { setEntryAssignees } from './assignees.js';
import { removeStalePeople } from './entry-people.js';
import { contentWriter, readEntryContent, type ContentColumn } from './content.js';
import { withTransaction } from './db.js';
import { isAllowedEmbedUrl } from '#lib/types.js';
import { summarizeMarkdown } from '#lib/markdown-summary.js';
import { stripQueryParams } from '#lib/url.js';
import { DomainError } from './errors.js';
import { notifyEntry, notifyUser } from './events.js';
import { withdrawReminders } from './inbox.js';
import { listSharedLabels, setEntryLabels } from './labels.js';
import { describeTransfer, getPerson, transferToOwner } from './members.js';
import { moveToTrash } from './trash.js';
import { syncEntryUploads } from './upload-access.js';
import { hideVersions, keepVersion } from './versions.js';
import { toVoting } from './votes.js';
import { defaultColumns } from './workspace.js';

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
  assignees_json: string;
  comment_count: number;
  attachment_count: number;
  votes_json: string;
  visitor_votes: number;
  votes_on: number;
  vote_limit: number | null;
  votes_stack: number;
  created_at: string;
  updated_at: string;
  card_count?: number;
  board_count?: number;
  is_shared?: number;
}

interface RawColumnRow {
  id: string;
  board_id: string;
  title: string;
  position: number;
  is_favorite: number;
  created_at: string;
  updated_at: string;
}

export function isContainerType(type: EntryType): type is 'board' | 'collection' {
  return type === 'board' || type === 'collection';
}

function mapEntry(actor: Actor, row: RawEntryRow): EntrySummary {
  const votes = JSON.parse(row.votes_json) as Array<[userId: number, count: number]>;
  const base: EntrySummary = {
    id: toApiId(actor, row.id),
    columnId: row.column_id,
    type: row.type,
    title: row.title,
    description: row.description,
    position: row.position,
    isFavorite: Boolean(row.is_favorite),
    dueDate: row.due_date,
    archivedAt: row.archived_at,
    labelIds: row.label_ids ? row.label_ids.split(',') : [],
    assignees: JSON.parse(row.assignees_json) as Person[],
    commentCount: Number(row.comment_count),
    attachmentCount: Number(row.attachment_count),
    voteCount: votes.reduce((sum, [, count]) => sum + count, Number(row.visitor_votes)),
    myVotes: votes.find(([userId]) => userId === actor.id)?.[1] ?? 0,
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
    base.isShared = Boolean(row.is_shared);
  }
  return base;
}

/**
 * Selects entries with labels and direct child counts. Append WHERE / ORDER BY clauses, and bind
 * the user ID first, since favorites are personal.
 */
const ENTRY_SELECT = `SELECT
  e.*,
  EXISTS (SELECT 1 FROM favorite_entries f WHERE f.user_id = ? AND f.entry_id = e.id) AS is_favorite,
  (SELECT group_concat(el.label_id) FROM entry_labels el WHERE el.entry_id = e.id) AS label_ids,
  (SELECT json_group_array(
     json_object('id', u.id, 'username', u.username, 'displayName', u.display_name)
     ORDER BY u.username_key)
   FROM entry_assignees a JOIN users u ON u.id = a.user_id WHERE a.entry_id = e.id) AS assignees_json,
  (SELECT COUNT(*) FROM comments co WHERE co.entry_id = e.id) AS comment_count,
  (SELECT COUNT(*) FROM attachments at
   WHERE at.entry_id = e.id AND at.deleted_at IS NULL) AS attachment_count,
  (SELECT json_group_array(json_array(v.user_id, v.count))
   FROM entry_votes v WHERE v.entry_id = e.id) AS votes_json,
  (SELECT COALESCE(SUM(vv.count), 0) FROM visitor_votes vv
   WHERE vv.entry_id = e.id) AS visitor_votes,
  (SELECT COUNT(*) FROM entries child JOIN columns cc ON cc.id = child.column_id
   WHERE cc.board_id = e.id AND child.archived_at IS NULL
     AND child.type IN ('card', 'link')) AS card_count,
  (SELECT COUNT(*) FROM entries child JOIN columns cc ON cc.id = child.column_id
   WHERE cc.board_id = e.id AND child.archived_at IS NULL
     AND child.type IN ('board', 'collection')) AS board_count,
  EXISTS (SELECT 1 FROM board_members m WHERE m.board_id = e.id) AS is_shared
FROM entries e`;

const COLUMN_SELECT = `SELECT
  c.*,
  EXISTS (SELECT 1 FROM favorite_columns f WHERE f.user_id = ? AND f.column_id = c.id) AS is_favorite
FROM columns c`;

function mapColumn(
  actor: Actor,
  row: RawColumnRow,
  entries: EntrySummary[] = [],
): ColumnWithEntries {
  return {
    id: row.id,
    boardId: toApiId(actor, row.board_id),
    title: row.title,
    position: row.position,
    isFavorite: Boolean(row.is_favorite),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    entries,
  };
}

function readEntry(db: DatabaseSync, actor: Actor, id: string): EntrySummary {
  const row = db
    .prepare(`${ENTRY_SELECT} WHERE e.id = ?`)
    .get(actor.id, id) as unknown as RawEntryRow;
  return mapEntry(actor, row);
}

function readColumn(db: DatabaseSync, actor: Actor, id: string): ColumnWithEntries {
  const row = db
    .prepare(`${COLUMN_SELECT} WHERE c.id = ?`)
    .get(actor.id, id) as unknown as RawColumnRow;
  return mapColumn(actor, row);
}

export function getEntry(db: DatabaseSync, actor: Actor, entryId: string): EntrySummary {
  return readEntry(db, actor, requireEntry(db, actor, entryId, 'viewer'));
}

const COMPACT_TEXT_LENGTH = 400;

/** Shortens long text for board pages, which only ever show the first few lines. */
export function compactEntry(entry: EntrySummary): EntrySummary {
  if (entry.type === 'card') {
    const summary = entry.description ? summarizeMarkdown(entry.description) : null;
    if (summary) summary.plainSnippet = summary.plainSnippet.slice(0, COMPACT_TEXT_LENGTH);
    return { ...entry, description: '', summary };
  }
  return { ...entry, description: entry.description.slice(0, COMPACT_TEXT_LENGTH) };
}

function getTemplateColumns(db: DatabaseSync, actor: Actor, templateId: string): ContentColumn[] {
  const row = db
    .prepare(
      `SELECT t.columns_json, c.columns_json AS content FROM templates t
       LEFT JOIN template_contents c ON c.template_id = t.id
       WHERE t.id = ? AND (t.user_id = ? OR t.is_shared = 1)`,
    )
    .get(templateId, actor.id) as { columns_json: string; content: string | null } | undefined;
  if (!row) {
    throw new DomainError(404, m.template_not_found());
  }
  if (row.content) return JSON.parse(row.content) as ContentColumn[];
  return emptyColumns(parseTemplateColumns(row.columns_json));
}

const emptyColumns = (titles: readonly string[]): ContentColumn[] =>
  titles.map((title) => ({ title, entries: [] }));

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
  actor: Actor,
  templateId: string | null | undefined,
): ContentColumn[] {
  if (templateId === null) return [];
  return templateId === undefined
    ? emptyColumns(defaultColumns())
    : getTemplateColumns(db, actor, templateId);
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

export function getBoardDetail(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  options: { compact?: boolean } = {},
): BoardDetail {
  const boardId = requireEntry(db, actor, apiBoardId, 'viewer', m.board_not_found());
  const boardRow = db
    .prepare(`${ENTRY_SELECT} WHERE e.id = ? AND e.type IN ('board', 'collection')`)
    .get(actor.id, boardId) as unknown as RawEntryRow | undefined;

  if (!boardRow) {
    throw new DomainError(404, m.board_not_found());
  }

  const colRows = db
    .prepare(`${COLUMN_SELECT} WHERE c.board_id = ? ORDER BY c.position ASC, c.created_at ASC`)
    .all(actor.id, boardId) as unknown as RawColumnRow[];

  const entryRows = db
    .prepare(
      `${ENTRY_SELECT}
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ? AND e.archived_at IS NULL
       ORDER BY e.position ASC, e.created_at ASC`,
    )
    .all(actor.id, boardId) as unknown as RawEntryRow[];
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
    const entry = mapEntry(actor, row);
    list.push(options.compact ? compactEntry(entry) : entry);
    byColumn.set(row.column_id, list);
  }

  const columns = colRows.map((c) => mapColumn(actor, c, byColumn.get(c.id)));
  const access = accessTo(db, actor, boardId)!;
  const ownerId = access === 'owner' ? null : ownerIdOf(db, boardId);

  return {
    board: {
      ...mapEntry(actor, boardRow),
      type: boardRow.type === 'collection' ? 'collection' : 'board',
    },
    breadcrumbs: getBreadcrumbs(db, actor, boardId),
    columns,
    archivedCount: Number(archived.n),
    access,
    canManage: canManage(db, actor, boardId),
    owner: ownerId === null ? null : getPerson(db, ownerId),
    isShared: audienceOf(db, boardId).length > 1,
    isPublic: isPublic(db, boardId),
    voting: toVoting(boardRow),
    labels: ownerId === null ? null : listSharedLabels(db, actor, ownerId),
  };
}

/**
 * Returns the user's Home, followed by the boards other people share with them. A shared board
 * inside another one the user can see is part of that tree instead of a root of its own.
 */
export function getBoardTree(db: DatabaseSync, actor: Actor): BoardTreeNode[] {
  const boardRows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT
         e.id,
         e.type,
         e.column_id AS parent_column_id,
         c.board_id AS parent_board_id,
         e.title,
         COALESCE(c.position, 0) AS col_pos,
         e.position,
         m.role AS member_role,
         c.board_id IN (SELECT id FROM visible_boards) AS parent_visible,
         EXISTS (SELECT 1 FROM board_members s WHERE s.board_id = e.id) AS is_shared
       FROM entries e
       LEFT JOIN columns c ON c.id = e.column_id
       LEFT JOIN board_members m ON m.board_id = e.id AND m.user_id = ?
       WHERE e.id IN (SELECT id FROM visible_boards)
         AND e.type IN ('board', 'collection') AND e.archived_at IS NULL
       ORDER BY col_pos ASC, e.position ASC, e.created_at ASC`,
    )
    .all(...visibleBoardsParams(actor), actor.id) as Array<{
    id: string;
    type: 'board' | 'collection';
    parent_column_id: string | null;
    parent_board_id: string | null;
    title: string;
    col_pos: number;
    position: number;
    member_role: MemberRole | null;
    parent_visible: number | null;
    is_shared: number;
  }>;

  const colRows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT c.id, c.board_id, c.title, c.position
       FROM columns c
       JOIN entries b ON b.id = c.board_id
       WHERE b.id IN (SELECT id FROM visible_boards) AND b.type = 'board'
       ORDER BY c.position ASC, c.created_at ASC`,
    )
    .all(...visibleBoardsParams(actor)) as Array<{
    id: string;
    board_id: string;
    title: string;
    position: number;
  }>;

  const boardNodes = new Map<string, BoardTreeNode>();
  const memberRoles = new Map<string, MemberRole | null>();
  for (const r of boardRows) {
    const apiId = toApiId(actor, r.id);
    memberRoles.set(apiId, r.member_role);
    boardNodes.set(apiId, {
      id: apiId,
      type: r.type,
      parentBoardId:
        r.parent_visible && r.parent_board_id ? toApiId(actor, r.parent_board_id) : null,
      parentColumnId: r.parent_visible ? r.parent_column_id : null,
      title: r.title,
      position: r.parent_visible ? r.position : 0,
      access: 'viewer',
      canManage: false,
      owner: null,
      isShared: Boolean(r.is_shared),
      columns: [],
      children: [],
    });
  }

  const colNodes = new Map<string, BoardTreeColumn>();
  for (const c of colRows) {
    const colNode: BoardTreeColumn = {
      id: c.id,
      boardId: toApiId(actor, c.board_id),
      title: c.title,
      position: c.position,
      boards: [],
    };
    colNodes.set(c.id, colNode);
    const parentBoard = boardNodes.get(colNode.boardId);
    if (parentBoard) {
      parentBoard.columns.push(colNode);
    }
  }

  const shared: BoardTreeNode[] = [];
  for (const node of boardNodes.values()) {
    const parentBoard = node.parentBoardId ? boardNodes.get(node.parentBoardId) : undefined;
    if (parentBoard?.type === 'collection') {
      parentBoard.children.push(node);
    } else if (node.parentColumnId && colNodes.has(node.parentColumnId)) {
      colNodes.get(node.parentColumnId)!.boards.push(node);
    } else if (!node.parentBoardId && node.id !== ROOT_BOARD_ID && !isArchived(db, node.id)) {
      shared.push(node);
    }
    // Anything else sits inside an archived board and stays hidden with it.
  }

  /** Access can be raised further down, but never reduced. */
  const setAccess = (node: BoardTreeNode, inherited: BoardAccess | null, owner: Person | null) => {
    const role = memberRoles.get(node.id) ?? 'viewer';
    node.access = inherited === 'owner' || inherited === 'editor' ? inherited : role;
    node.canManage = inherited === 'owner' || inherited === 'editor';
    node.owner = owner;
    const children = [...node.children, ...node.columns.flatMap((c) => c.boards)];
    for (const child of children) setAccess(child, node.access, owner);
  };
  const home = boardNodes.get(ROOT_BOARD_ID)!;
  setAccess(home, 'owner', null);
  home.canManage = false;
  for (const node of shared) setAccess(node, null, getPerson(db, ownerIdOf(db, node.id)!));
  shared.sort((a, b) => a.title.localeCompare(b.title));
  return [home, ...shared];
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
  input: { title?: string; position?: number; isFavorite?: boolean },
): ColumnWithEntries {
  return withTransaction(db, () => {
    // Favorites are personal, so everyone who sees the column can set them.
    const changesColumn = input.title !== undefined || input.position !== undefined;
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

export function createEntry(
  db: DatabaseSync,
  actor: Actor,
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
    const boardId = requireColumn(db, actor, columnId, 'editor');

    if (input.type === 'link' && !input.url) {
      throw new DomainError(400, m.url_is_required_for_link_entries());
    }
    if (input.type === 'link' && input.embedUrl && !isAllowedEmbedUrl(input.embedUrl)) {
      throw new DomainError(400, m.only_youtube_and_vimeo_embed_urls_are());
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
      `INSERT INTO entries (id, column_id, type, title, description, position, url, preview_image, site_name, embed_url, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      actor.id,
    );

    if (input.type === 'collection') {
      // Collections store their entries in a single internal hidden column
      db.prepare(
        `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, 'Items', 0)`,
      ).run(crypto.randomUUID(), id);
    } else if (input.type === 'board') {
      const columns = resolveNewColumns(db, actor, input.templateId);
      contentWriter(db, actor, ownerIdOf(db, boardId)!).addColumns(id, columns);
    }

    syncEntryUploads(db, actor, id);
    const entry = readEntry(db, actor, id);
    logActivity(db, actor, boardId, 'created', entry, columnDetail(db, columnId));
    notifyEntry(db, id);
    return entry;
  });
}

const COPY_SUFFIX = ' (copy)';
const MAX_TITLE_LENGTH = 200;

/** Adds a copy of an entry with everything inside it, right below the original. */
export function duplicateEntry(db: DatabaseSync, actor: Actor, apiEntryId: string): EntrySummary {
  return withTransaction(db, () => {
    const entryId = requireEntry(db, actor, apiEntryId, 'editor');
    const entry = db
      .prepare(
        `SELECT e.column_id, e.position, e.archived_at, c.board_id
         FROM entries e LEFT JOIN columns c ON c.id = e.column_id WHERE e.id = ?`,
      )
      .get(entryId) as {
      column_id: string | null;
      position: number;
      archived_at: string | null;
      board_id: string;
    };
    if (!entry.column_id) throw new DomainError(400, m.home_cannot_be_duplicated());
    requireManage(db, actor, entryId);
    if (entry.archived_at) {
      throw new DomainError(400, m.restore_this_entry_before_duplicating());
    }

    const content = readEntryContent(db, entryId);
    const title = content.title.slice(0, MAX_TITLE_LENGTH - COPY_SUFFIX.length).trimEnd();
    content.title = title + COPY_SUFFIX;
    db.prepare(
      `UPDATE entries SET position = position + 1
       WHERE column_id = ? AND archived_at IS NULL AND position > ?`,
    ).run(entry.column_id, entry.position);
    const id = contentWriter(db, actor, ownerIdOf(db, entryId)!).addEntry(
      entry.column_id,
      content,
      entry.position + 1,
    );

    const copy = readEntry(db, actor, id);
    logActivity(db, actor, entry.board_id, 'created', copy, columnDetail(db, entry.column_id));
    notifyEntry(db, id);
    return copy;
  });
}

/** How the activity log calls the columns that hold the content of an entry. */
const FIELD_NAMES: Partial<Record<keyof RawEntryRow, string>> = {
  title: 'title',
  description: 'description',
  due_date: 'due date',
};

/** Earlier values of these are kept. */
const VERSIONED_FIELDS: Array<keyof RawEntryRow> = ['title', 'description', 'url'];

/** Returns the database ID of the board an entry is on, or null for Home. */
function boardAround(db: DatabaseSync, entryId: string): string | null {
  const row = db
    .prepare('SELECT c.board_id FROM entries e JOIN columns c ON c.id = e.column_id WHERE e.id = ?')
    .get(entryId) as { board_id: string } | undefined;
  return row?.board_id ?? null;
}

/** Names a column in the activity log. Collections hide theirs. */
function columnDetail(db: DatabaseSync, columnId: string): { column?: string } {
  const row = db
    .prepare(
      `SELECT c.title, b.type FROM columns c JOIN entries b ON b.id = c.board_id WHERE c.id = ?`,
    )
    .get(columnId) as { title: string; type: EntryType };
  return row.type === 'collection' ? {} : { column: row.title };
}

export interface EntryUpdate {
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
  assigneeIds?: number[];
  archived?: boolean;
  expectedRevision?: number;
  transferOwnership?: boolean;
}

export function updateEntry(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  input: EntryUpdate,
): EntrySummary {
  return withTransaction(db, () => {
    const entryId = applyEntryUpdate(db, actor, apiEntryId, input);
    return readEntry(db, actor, entryId);
  });
}

/** Does the work of `updateEntry`. Must run inside a transaction. Returns the database ID. */
export function applyEntryUpdate(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  input: EntryUpdate,
): string {
  // Favorites are personal, so everyone who sees the entry can set them.
  const { isFavorite, expectedRevision, ...shared } = input;
  const changesEntry = Object.values(shared).some((value) => value !== undefined);
  const entryId = requireEntry(db, actor, apiEntryId, changesEntry ? 'editor' : 'viewer');
  const entry = db
    .prepare('SELECT * FROM entries WHERE id = ?')
    .get(entryId) as unknown as RawEntryRow;

  if (expectedRevision !== undefined && expectedRevision !== entry.revision) {
    throw new DomainError(409, m.this_entry_was_changed_somewhere_else_in());
  }
  if (entry.type === 'link') {
    if (input.url !== undefined && !input.url) {
      throw new DomainError(400, m.url_is_required_for_link_entries());
    }
  } else if (input.url || input.previewImage || input.siteName || input.embedUrl) {
    throw new DomainError(400, m.only_links_can_have_a_url_and());
  }
  if (input.embedUrl && !isAllowedEmbedUrl(input.embedUrl)) {
    throw new DomainError(400, m.only_youtube_and_vimeo_embed_urls_are());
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
    input.labelIds !== undefined &&
    setEntryLabels(db, ownerIdOf(db, entryId), entryId, input.labelIds);
  if (input.assigneeIds?.length && !entry.column_id) {
    throw new DomainError(400, m.nobody_can_be_assigned_to_home());
  }
  const assigned =
    input.assigneeIds === undefined
      ? null
      : setEntryAssignees(db, actor, entryId, input.assigneeIds);
  if (changes.length > 0 || labelsChanged || assigned) {
    const assignments = changes.map(([column]) => `${column} = ?, `).join('');
    db.prepare(
      `UPDATE entries SET ${assignments}revision = revision + 1, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(...changes.map(([, value]) => value), entryId);

    if (changes.some(([column]) => VERSIONED_FIELDS.includes(column))) {
      keepVersion(db, actor, entryId, entry);
    }

    const subject = { id: entryId, type: entry.type, title: input.title?.trim() ?? entry.title };
    // Boards have a log of their own, which people can see who do not see the board around it.
    const logBoardId = isContainerType(entry.type) ? entryId : boardAround(db, entryId)!;
    const fields = new Set(changes.map(([column]) => FIELD_NAMES[column] ?? 'link'));
    if (labelsChanged) fields.add('labels');
    if (assigned?.length === 0) fields.add('people');
    if (fields.size > 0) {
      logActivity(db, actor, logBoardId, 'edited', subject, { fields: [...fields] });
    }
    if (assigned?.length) {
      logActivity(db, actor, logBoardId, 'assigned', subject, { people: assigned });
    }
    notifyEntry(db, entryId);
  }
  if (changes.length > 0) syncEntryUploads(db, actor, entryId);
  if (changes.some(([column]) => column === 'due_date')) withdrawReminders(db, entryId);

  // Favorites and the archive are organization, not content, so they leave the revision alone.
  if (isFavorite !== undefined) {
    db.prepare(
      isFavorite
        ? 'INSERT OR IGNORE INTO favorite_entries (user_id, entry_id) VALUES (?, ?)'
        : 'DELETE FROM favorite_entries WHERE user_id = ? AND entry_id = ?',
    ).run(actor.id, entryId);
    notifyUser(actor.id, [boardAround(db, entryId) ?? entryId, entryId]);
  }

  if (input.archived !== undefined && input.archived !== Boolean(entry.archived_at)) {
    if (!entry.column_id) {
      throw new DomainError(400, m.the_root_board_cannot_be_archived());
    }
    requireManage(db, actor, entryId);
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
    const boardId = boardAround(db, entryId)!;
    logActivity(db, actor, boardId, input.archived ? 'archived' : 'unarchived', {
      id: entryId,
      type: entry.type,
      title: input.title?.trim() ?? entry.title,
    });
    notifyEntry(db, entryId, { inside: true });
  }

  const isMoving =
    input.columnId !== undefined ||
    input.position !== undefined ||
    input.targetBoardId !== undefined;

  if (isMoving) {
    if (!entry.column_id) {
      throw new DomainError(400, m.the_root_board_cannot_be_moved());
    }
    requireManage(db, actor, entryId);
    if (input.archived ?? Boolean(entry.archived_at)) {
      throw new DomainError(400, m.restore_this_entry_before_moving());
    }

    let destColumnId = entry.column_id;
    let destBoardId: string;

    if (input.targetBoardId !== undefined) {
      const targetId = requireEntry(
        db,
        actor,
        input.targetBoardId,
        'editor',
        m.target_board_not_found(),
      );
      const targetBoard = db
        .prepare(`SELECT id FROM entries WHERE id = ? AND type IN ('board', 'collection')`)
        .get(targetId) as { id: string } | undefined;
      if (!targetBoard) {
        throw new DomainError(404, m.target_board_not_found());
      }
      const firstCol = db
        .prepare(
          `SELECT id FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC LIMIT 1`,
        )
        .get(targetBoard.id) as { id: string } | undefined;
      if (!firstCol) {
        throw new DomainError(400, m.target_board_has_no_columns_to_drop());
      }
      destColumnId = firstCol.id;
      destBoardId = targetBoard.id;
    } else if (input.columnId !== undefined) {
      destColumnId = input.columnId;
      destBoardId = requireColumn(db, actor, input.columnId, 'editor', m.target_column_not_found());
    } else {
      const currentCol = db
        .prepare('SELECT board_id FROM columns WHERE id = ?')
        .get(destColumnId) as { board_id: string };
      destBoardId = currentCol.board_id;
    }

    // Prevent moving a board or collection into itself or any descendant
    if (isContainerType(entry.type) && isDescendantOrSelf(db, destBoardId, entryId)) {
      throw new DomainError(400, m.cannot_move_a_type_into_itself_or({ type: entry.type }));
    }

    const oldColumnId = entry.column_id;
    const newOwnerId = ownerIdOf(db, destBoardId)!;
    const ownerId = ownerIdOf(db, entryId);
    if (newOwnerId !== ownerId) {
      if (ownerId !== actor.id) {
        throw new DomainError(403, m.only_the_owner_can_move_items_out());
      }
      if (!input.transferOwnership) {
        throw new DomainError(428, describeTransfer(db, [entryId], newOwnerId));
      }
    }
    const oldBoardId = boardAround(db, entryId)!;
    const oldAudience = new Set(audienceOf(db, entryId));
    const subject = { id: entryId, type: entry.type, title: input.title?.trim() ?? entry.title };
    const changesBoard = oldBoardId !== destBoardId;
    notifyEntry(db, entryId, { inside: changesBoard });
    if (oldColumnId !== destColumnId) {
      db.prepare(`UPDATE entries SET column_id = ? WHERE id = ?`).run(destColumnId, entryId);
    }
    if (newOwnerId !== ownerId) transferToOwner(db, entryId, newOwnerId);
    if (changesBoard) {
      removeStalePeople(db, entryId);
      // Its log and its versions were written for the people who could see it until now.
      if (audienceOf(db, entryId).some((id) => !oldAudience.has(id))) {
        clearActivity(db, entryId);
        hideVersions(db, entryId);
      }
      // Neither side learns the name of the other board.
      logActivity(db, actor, oldBoardId, 'moved_out', subject);
      logActivity(db, actor, destBoardId, 'moved_in', subject, columnDetail(db, destColumnId));
      notifyEntry(db, entryId, { inside: true });
    } else if (oldColumnId !== destColumnId) {
      logActivity(db, actor, destBoardId, 'moved', subject, columnDetail(db, destColumnId));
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

    const updatePos = db.prepare(`UPDATE entries SET position = ? WHERE id = ? AND position != ?`);
    withoutSelf.forEach((s, idx) => updatePos.run(idx, s.id, idx));

    if (oldColumnId !== destColumnId) {
      reindexEntries(db, oldColumnId);
    }
  }

  return entryId;
}

export function getEntryCascadeStats(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
): CascadeStats {
  const entryId = requireEntry(db, actor, apiEntryId, 'viewer');
  const entry = db.prepare('SELECT type FROM entries WHERE id = ?').get(entryId) as {
    type: EntryType;
  };
  if (!isContainerType(entry.type)) {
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
  actor: Actor,
  apiEntryId: string,
  input: { targetType: 'board' | 'collection'; templateId?: string | null },
): BoardDetail {
  return withTransaction(db, () => {
    const entryId = requireEntry(
      db,
      actor,
      apiEntryId,
      'editor',
      m.board_or_collection_not_found(),
    );
    const entry = db.prepare('SELECT type FROM entries WHERE id = ?').get(entryId) as {
      type: EntryType;
    };
    if (!isContainerType(entry.type)) {
      throw new DomainError(400, m.only_boards_and_collections_can_be_converted());
    }
    if (entry.type === input.targetType) {
      throw new DomainError(400, m.entry_is_already_a_type({ type: input.targetType }));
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
      // Converting collection -> board. This only uses the columns of the template.
      const columnsToCreate = resolveNewColumns(db, actor, input.templateId);

      if (columnsToCreate.length === 0 && existingEntries.length > 0) {
        throw new DomainError(400, m.select_a_template_with_at_least_one());
      }

      // Insert new template columns FIRST so deleting the old hidden column never cascades entries
      const newColIds: string[] = [];
      const insertCol = db.prepare(
        `INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, ?, ?)`,
      );
      columnsToCreate.forEach(({ title }, idx) => {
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

    const detail = getBoardDetail(db, actor, entryId);
    logActivity(db, actor, entryId, 'converted', { ...detail.board, id: entryId });
    notifyEntry(db, entryId, { inside: true });
    return detail;
  });
}

/** Makes addresses comparable that lead to the same page. */
export function normalizeUrlForLookup(rawUrl: string): string {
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

export function findLinksByUrl(
  db: DatabaseSync,
  actor: Actor,
  rawUrl: string,
): DuplicateLinkMatch[] {
  const targetNorm = normalizeUrlForLookup(rawUrl);
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.id, e.title, e.url, c.board_id, c.title AS col_title
       FROM entries e
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id IN (SELECT id FROM visible_boards)
         AND e.type = 'link' AND e.url IS NOT NULL`,
    )
    .all(...visibleBoardsParams(actor)) as Array<{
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
        boardId: toApiId(actor, r.board_id),
        location: locationOf(db, actor, r.board_id, r.col_title),
      });
    }
  }
  return matches;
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

export function listArchivedEntries(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
): ArchivedEntry[] {
  const boardId = requireEntry(db, actor, apiBoardId, 'viewer', m.board_not_found());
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

/** Moves an entry and everything nested in it to the trash. Returns the trash item ID. */
export function deleteEntry(db: DatabaseSync, actor: Actor, apiEntryId: string): string {
  return withTransaction(db, () => applyEntryDeletion(db, actor, apiEntryId));
}

/** Does the work of `deleteEntry`. Must run inside a transaction. */
export function applyEntryDeletion(db: DatabaseSync, actor: Actor, apiEntryId: string): string {
  const entryId = requireEntry(db, actor, apiEntryId, 'editor');
  if (entryId === actor.rootBoardId) {
    throw new DomainError(400, m.the_root_board_cannot_be_deleted());
  }
  requireManage(db, actor, entryId);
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
    throw new DomainError(404, m.entry_not_found());
  }
  const owner = ownerOf(db, entryId)!;
  const trashId = moveToTrash(db, owner.id, actor.id, {
    kind: 'entry',
    id: entryId,
    type: entry.type,
    title: entry.title,
    location: locationOf(db, owner, entry.board_id, entry.column_title),
    boardId: entry.board_id,
    columnId: entry.column_id,
    position: entry.position,
  });
  logActivity(db, actor, entry.board_id, 'deleted', { id: entryId, ...entry });
  // Also for cards, since the sidebar counts the items in the trash.
  notifyEntry(db, entryId, { inside: true, sidebar: true });
  db.prepare('DELETE FROM entries WHERE id = ?').run(entryId);
  reindexEntries(db, entry.column_id);
  return trashId;
}
