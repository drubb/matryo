import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import type {
  Attachment,
  EntryLabel,
  EntrySummary,
  EntryType,
  PublicBoardDetail,
  PublicEntryDetail,
} from '#lib/types.js';
import { requirePublicEntry, requirePublicLink } from './access.js';
import { findAttachment, readAttachments } from './attachments.js';
import { readPath } from './board-path.js';
import { compactEntry, isContainerType } from './boards.js';
import { DomainError } from './errors.js';
import { siteOrigin } from './site-icons.js';
import { moveUploadRefs, uploadNamesIn } from './upload-refs.js';
import { linkAllowsVotes, readPublicVotes, type PublicVoter } from './visitor-votes.js';
import { toVoting } from './votes.js';

/**
 * What people without an account see of a board with a public link. Everything here is listed one
 * by one, so that new data about entries stays private until somebody decides otherwise.
 */
interface PublicEntryRow {
  id: string;
  column_id: string | null;
  type: EntryType;
  title: string;
  description: string;
  position: number;
  url: string | null;
  preview_image: string | null;
  site_name: string | null;
  embed_url: string | null;
  due_date: string | null;
  is_done: number;
  votes_on: number;
  vote_limit: number | null;
  votes_stack: number;
  label_ids: string | null;
  attachment_count: number;
  card_count: number;
  board_count: number;
}

const countInside = (types: string) => `(SELECT COUNT(*) FROM entries child
   JOIN columns cc ON cc.id = child.column_id
   WHERE cc.board_id = e.id AND child.archived_at IS NULL AND child.type IN (${types}))`;

const PUBLIC_ENTRY_SELECT = `SELECT
  e.id, e.column_id, e.type, e.title, e.description, e.position, e.url, e.preview_image,
  e.site_name, e.embed_url, e.due_date, e.done_at IS NOT NULL AS is_done, e.votes_on, e.vote_limit, e.votes_stack,
  (SELECT group_concat(el.label_id) FROM entry_labels el WHERE el.entry_id = e.id) AS label_ids,
  (SELECT COUNT(*) FROM attachments at
   WHERE at.entry_id = e.id AND at.deleted_at IS NULL) AS attachment_count,
  ${countInside(`'card', 'link'`)} AS card_count,
  ${countInside(`'board', 'collection'`)} AS board_count
FROM entries e`;

const apiPath = (token: string) => `/api/public/${encodeURIComponent(token)}`;

/** Images need an address that works without signing in. */
const withPublicImages = (text: string, token: string) =>
  moveUploadRefs(text, `${apiPath(token)}/uploads`);

function mapPublicEntry(row: PublicEntryRow, token: string): EntrySummary {
  const entry: EntrySummary = {
    id: row.id,
    columnId: row.column_id,
    type: row.type,
    title: row.title,
    description: row.description,
    position: row.position,
    dueDate: row.due_date,
    isDone: Boolean(row.is_done),
    labelIds: row.label_ids ? row.label_ids.split(',') : [],
    attachmentCount: Number(row.attachment_count),
    // The same for every entry, since visitors do not get to know these, or votes only on some boards
    archivedAt: null,
    assignees: [],
    commentCount: 0,
    voteCount: 0,
    myVotes: 0,
    revision: 0,
    createdAt: '',
    updatedAt: '',
  };
  if (row.type === 'link') {
    entry.url = row.url;
    entry.previewImage = row.preview_image && withPublicImages(row.preview_image, token);
    entry.siteName = row.site_name;
    entry.embedUrl = row.embed_url;
    entry.siteIconUrl = `${apiPath(token)}/entries/${encodeURIComponent(row.id)}/icon`;
  }
  if (isContainerType(row.type)) {
    entry.cardCount = Number(row.card_count);
    entry.boardCount = Number(row.board_count);
  }
  return entry;
}

function compactPublicEntry(row: PublicEntryRow, token: string): EntrySummary {
  const entry = compactEntry(mapPublicEntry(row, token));
  const image = entry.summary?.firstImageUrl;
  if (image) entry.summary!.firstImageUrl = withPublicImages(image, token);
  return entry;
}

/** Reads the board of a public link, or one inside it. */
export function getPublicBoard(
  db: DatabaseSync,
  token: string,
  innerBoardId?: string,
  voter: PublicVoter = {},
): PublicBoardDetail {
  const boardId = innerBoardId ?? requirePublicLink(db, token);
  const linkBoardId = requirePublicEntry(db, token, boardId);
  const board = db
    .prepare(`${PUBLIC_ENTRY_SELECT} WHERE e.id = ? AND e.type IN ('board', 'collection')`)
    .get(boardId) as PublicEntryRow | undefined;
  if (!board) throw new DomainError(404, m.board_not_found());

  const columns = db
    .prepare(
      `SELECT id, title, position, marks_done FROM columns WHERE board_id = ?
       ORDER BY position ASC, created_at ASC`,
    )
    .all(boardId) as Array<{ id: string; title: string; position: number; marks_done: number }>;
  const rows = db
    .prepare(
      `${PUBLIC_ENTRY_SELECT}
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id = ? AND e.archived_at IS NULL
       ORDER BY e.position ASC, e.created_at ASC`,
    )
    .all(boardId) as unknown as PublicEntryRow[];
  const voting = linkAllowsVotes(db, token) && board.votes_on ? toVoting(board) : null;
  const votes = voting ? readPublicVotes(db, boardId, voter) : null;
  const byColumn = Map.groupBy(rows, (row) => row.column_id);

  return {
    board: {
      ...mapPublicEntry(board, token),
      type: board.type === 'collection' ? 'collection' : 'board',
    },
    breadcrumbs: readPath(db, boardId, new Set([linkBoardId])),
    columns: columns.map((c) => ({
      id: c.id,
      boardId,
      title: c.title,
      position: c.position,
      marksDone: Boolean(c.marks_done),
      createdAt: '',
      updatedAt: '',
      entries: (byColumn.get(c.id) ?? []).map((row) => ({
        ...compactPublicEntry(row, token),
        ...votes?.get(row.id),
      })),
    })),
    labels: readUsedLabels(db, [board, ...rows]),
    voting,
  };
}

function readUsedLabels(db: DatabaseSync, rows: PublicEntryRow[]): EntryLabel[] {
  const ids = [...new Set(rows.flatMap((row) => row.label_ids?.split(',') ?? []))];
  return db
    .prepare(
      `SELECT id, name, color FROM labels WHERE id IN (SELECT value FROM json_each(?))
       ORDER BY name COLLATE NOCASE ASC`,
    )
    .all(JSON.stringify(ids)) as unknown as EntryLabel[];
}

/** Reads the whole text and the files of a card or link. */
export function getPublicEntry(
  db: DatabaseSync,
  token: string,
  entryId: string,
): PublicEntryDetail {
  requirePublicEntry(db, token, entryId);
  const row = db
    .prepare(`${PUBLIC_ENTRY_SELECT} WHERE e.id = ? AND e.type IN ('card', 'link')`)
    .get(entryId) as PublicEntryRow | undefined;
  if (!row) throw new DomainError(404, m.entry_not_found());
  const entry = mapPublicEntry(row, token);
  if (entry.type === 'card') entry.description = withPublicImages(entry.description, token);
  return {
    entry,
    attachments: readAttachments(db, entryId).map(({ id, name, size, createdAt }): Attachment => ({
      id,
      name,
      size,
      createdAt,
    })),
  };
}

const isVisible = (db: DatabaseSync, token: string, entryId: string): boolean => {
  try {
    requirePublicEntry(db, token, entryId);
    return true;
  } catch (err) {
    if (err instanceof DomainError) return false;
    throw err;
  }
};

/** An image that is only part of an earlier version of a text is not public. */
export function canReadPublicUpload(db: DatabaseSync, token: string, filename: string): boolean {
  const name = filename.toLowerCase();
  const entries = db
    .prepare(
      `SELECT e.id, e.description, e.preview_image
       FROM entry_uploads u JOIN entries e ON e.id = u.entry_id WHERE u.filename = ?`,
    )
    .all(name) as Array<{ id: string; description: string; preview_image: string | null }>;
  return entries.some(
    (e) => uploadNamesIn(e.description, e.preview_image).has(name) && isVisible(db, token, e.id),
  );
}

/** Finds an attached file. The path is one on the disk of the server. */
export function openPublicAttachment(
  db: DatabaseSync,
  token: string,
  id: string,
  dir?: string,
): { name: string; path: string } {
  const file = findAttachment(db, id, dir);
  if (!file || !isVisible(db, token, file.entryId)) {
    throw new DomainError(404, m.file_not_found());
  }
  return { name: file.name, path: file.path };
}

/** The site whose icon a link needs. Visitors must not make the server contact any other one. */
export function getPublicSiteOrigin(
  db: DatabaseSync,
  token: string,
  entryId: string,
): string | null {
  requirePublicEntry(db, token, entryId);
  const row = db.prepare('SELECT url FROM entries WHERE id = ?').get(entryId) as {
    url: string | null;
  };
  return row.url ? siteOrigin(row.url) : null;
}
