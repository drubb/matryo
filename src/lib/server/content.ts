import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { LABEL_COLORS, type BoardVoting, type EntryType, type LabelColor } from '#lib/types.js';
import type { Actor } from './access.js';
import { DomainError } from './errors.js';
import { listLabels, listSharedLabels } from './labels.js';
import { httpUrlSchema, isAllowedEmbedUrl, previewImageSchema, votingSchema } from './schemas.js';
import { syncEntryUploads } from './upload-access.js';
import { uploadNamesIn } from './upload-refs.js';
import { toVoting, type VotingRow } from './votes.js';

/**
 * Copies of entries with everything inside them, for duplicates and templates. Comments, votes, earlier
 * versions, assigned people, favorites, archived entries, members of boards, and whether an entry is
 * done stay out.
 */
export interface ContentEntry {
  type: EntryType;
  title: string;
  description: string;
  url?: string;
  previewImage?: string;
  siteName?: string;
  embedUrl?: string;
  dueDate?: string;
  labels?: Array<{ name: string; color: LabelColor }>;
  /** Copies share the files on the disk, which stay until nothing uses them anymore. */
  attachments?: Array<{ file: string; name: string; size: number }>;
  /** Images that the original could show, so that a copy can show them to other people as well. */
  uploads?: string[];
  /** Rules of a board where voting is turned on. */
  voting?: BoardVoting;
  columns?: ContentColumn[];
}

export interface ContentColumn {
  title: string;
  /** Entries in such a column start as not done, like all copies. */
  marksDone?: boolean;
  entries: ContentEntry[];
}

const isContainerType = (type: EntryType) => type === 'board' || type === 'collection';

export const MAX_CONTENT_ENTRIES = 2000;

/** Lists all entries in these columns and further inside. */
export function* entriesIn<T extends { columns?: Array<{ entries: T[] }> }>(
  columns: Array<{ entries: T[] }>,
): Generator<T> {
  for (const { entries } of columns) {
    for (const entry of entries) {
      yield entry;
      if (entry.columns) yield* entriesIn(entry.columns);
    }
  }
}

interface EntryRow extends VotingRow {
  id: string;
  type: EntryType;
  title: string;
  description: string;
  url: string | null;
  preview_image: string | null;
  site_name: string | null;
  embed_url: string | null;
  due_date: string | null;
}

/** Reads entries as they are now. Callers check access, which applies to everything inside too. */
function contentReader(db: DatabaseSync) {
  const columnsOf = db.prepare(
    'SELECT id, title, marks_done FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC',
  );
  const entriesOf = db.prepare(
    `SELECT * FROM entries WHERE column_id = ? AND archived_at IS NULL
     ORDER BY position ASC, created_at ASC`,
  );
  const labelsOf = db.prepare(
    `SELECT l.name, l.color FROM entry_labels el JOIN labels l ON l.id = el.label_id
     WHERE el.entry_id = ? ORDER BY l.name`,
  );
  const attachmentsOf = db.prepare(
    `SELECT file, name, size FROM attachments WHERE entry_id = ? AND deleted_at IS NULL
     ORDER BY created_at ASC, rowid ASC`,
  );
  const uploadsOf = db.prepare('SELECT filename FROM entry_uploads WHERE entry_id = ?');
  let count = 0;

  function readColumns(boardId: string): ContentColumn[] {
    const columns = columnsOf.all(boardId) as Array<{
      id: string;
      title: string;
      marks_done: number;
    }>;
    return columns.map(({ id, title, marks_done }) => ({
      title,
      ...(marks_done ? { marksDone: true } : {}),
      entries: (entriesOf.all(id) as unknown as EntryRow[]).map(readEntry),
    }));
  }

  function readEntry(row: EntryRow): ContentEntry {
    if (++count > MAX_CONTENT_ENTRIES) {
      throw new DomainError(
        400,
        m.only_up_to_count_entries_can_be_copied({ count: MAX_CONTENT_ENTRIES }),
      );
    }
    const entry: ContentEntry = {
      type: row.type,
      title: row.title,
      description: row.description,
    };
    if (row.url) entry.url = row.url;
    if (row.preview_image) entry.previewImage = row.preview_image;
    if (row.site_name) entry.siteName = row.site_name;
    if (row.embed_url) entry.embedUrl = row.embed_url;
    if (row.due_date) entry.dueDate = row.due_date;
    const labels = labelsOf.all(row.id) as unknown as NonNullable<ContentEntry['labels']>;
    if (labels.length > 0) entry.labels = labels.map(({ name, color }) => ({ name, color }));
    const files = attachmentsOf.all(row.id) as unknown as NonNullable<ContentEntry['attachments']>;
    if (files.length > 0) {
      entry.attachments = files.map(({ file, name, size }) => ({ file, name, size: Number(size) }));
    }
    const used = uploadNamesIn(row.description, row.preview_image);
    if (used.size > 0) {
      // Those that are missing here were not visible on the original either.
      const linked = uploadsOf.all(row.id) as Array<{ filename: string }>;
      entry.uploads = linked.map((u) => u.filename).filter((name) => used.has(name));
    }
    if (isContainerType(row.type)) {
      if (row.votes_on) entry.voting = toVoting(row);
      entry.columns = readColumns(row.id);
    }
    return entry;
  }

  return { readColumns, readEntry };
}

export function readEntryContent(db: DatabaseSync, entryId: string): ContentEntry {
  const row = db.prepare('SELECT * FROM entries WHERE id = ?').get(entryId) as unknown as EntryRow;
  return contentReader(db).readEntry(row);
}

export function readBoardContent(db: DatabaseSync, boardId: string): ContentColumn[] {
  return contentReader(db).readColumns(boardId);
}

/**
 * Finds labels of the owner by name. Missing ones are only created in the user's own list, and
 * names that the user could not know are treated as missing.
 */
function labelFinder(db: DatabaseSync, actor: Actor, ownerId: number) {
  const isOwn = ownerId === actor.id;
  let known: Map<string, string> | undefined;
  return (name: string, color: LabelColor): string | undefined => {
    known ??= new Map(
      (isOwn ? listLabels(db, actor) : listSharedLabels(db, actor, ownerId)).map((l) => [
        l.name.toLowerCase(),
        l.id,
      ]),
    );
    const key = name.toLowerCase();
    if (!known.has(key) && isOwn) {
      const id = crypto.randomUUID();
      db.prepare('INSERT INTO labels (id, user_id, name, color) VALUES (?, ?, ?, ?)').run(
        id,
        actor.id,
        name,
        color,
      );
      known.set(key, id);
    }
    return known.get(key);
  };
}

/** Adds copies to boards of the given owner. Use it inside a transaction. */
export function contentWriter(db: DatabaseSync, actor: Actor, ownerId: number) {
  const findLabel = labelFinder(db, actor, ownerId);
  const insertColumn = db.prepare(
    'INSERT INTO columns (id, board_id, title, position, marks_done) VALUES (?, ?, ?, ?, ?)',
  );
  const insertEntry = db.prepare(
    `INSERT INTO entries (id, column_id, type, title, description, position, url, preview_image,
       site_name, embed_url, due_date, created_by, votes_on, vote_limit, votes_stack)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertLabel = db.prepare(
    'INSERT OR IGNORE INTO entry_labels (entry_id, label_id) VALUES (?, ?)',
  );
  const insertAttachment = db.prepare(
    'INSERT INTO attachments (id, entry_id, file, name, size) VALUES (?, ?, ?, ?, ?)',
  );

  function addColumns(boardId: string, columns: ContentColumn[]): void {
    columns.forEach(({ title, marksDone, entries }, position) => {
      const columnId = crypto.randomUUID();
      insertColumn.run(columnId, boardId, title, position, Number(marksDone ?? false));
      entries.forEach((entry, index) => addEntry(columnId, entry, index));
    });
  }

  function addEntry(columnId: string, entry: ContentEntry, position: number): string {
    const id = crypto.randomUUID();
    insertEntry.run(
      id,
      columnId,
      entry.type,
      entry.title,
      entry.description,
      position,
      entry.url ?? null,
      entry.previewImage ?? null,
      entry.siteName ?? null,
      entry.embedUrl ?? null,
      entry.dueDate ?? null,
      actor.id,
      Number(entry.voting?.enabled ?? false),
      entry.voting?.limit ?? null,
      Number(entry.voting?.stackable ?? false),
    );
    for (const { name, color } of entry.labels ?? []) {
      const labelId = findLabel(name, color);
      if (labelId) insertLabel.run(id, labelId);
    }
    for (const { file, name, size } of entry.attachments ?? []) {
      insertAttachment.run(crypto.randomUUID(), id, file, name, size);
    }
    if (entry.uploads?.length) syncEntryUploads(db, actor, id, new Set(entry.uploads));
    if (entry.columns) addColumns(id, entry.columns);
    return id;
  }

  return { addColumns, addEntry };
}

/** The content of a template in an export. Files are paths in the ZIP file. */
const exportedEntrySchema = z
  .object({
    type: z.enum(['card', 'board', 'link', 'collection']),
    title: z.string().min(1).max(200),
    description: z.string().max(50000).default(''),
    url: httpUrlSchema.optional(),
    previewImage: previewImageSchema.optional(),
    siteName: z.string().optional(),
    embedUrl: z.string().refine(isAllowedEmbedUrl, 'disallowed embed address').optional(),
    labels: z
      .array(z.object({ name: z.string().min(1).max(40), color: z.enum(LABEL_COLORS) }))
      .optional(),
    attachments: z
      .array(z.object({ path: z.string().min(1).max(1000), name: z.string().min(1).max(500) }))
      .optional(),
    voting: votingSchema.optional(),
    get columns() {
      return exportedColumnsSchema.optional();
    },
  })
  .refine((e) => (e.type === 'link') === (e.url !== undefined), 'link without an address')
  .refine((e) => !e.voting || isContainerType(e.type), 'voting outside of a board')
  .refine((e) => !e.attachments || !isContainerType(e.type), 'files on a board')
  .refine(
    (e) =>
      isContainerType(e.type)
        ? e.columns !== undefined && (e.type === 'board' || e.columns.length === 1)
        : e.columns === undefined,
    'entries in a wrong place',
  );

export const exportedColumnsSchema = z.array(
  z.object({
    title: z.string().min(1).max(120),
    marksDone: z.boolean().optional(),
    get entries() {
      return z.array(exportedEntrySchema);
    },
  }),
);

export type ExportedColumn = z.output<typeof exportedColumnsSchema>[number];
type ExportedEntry = ExportedColumn['entries'][number];

/** Replaces the files of all entries, for example by their paths in an export. */
export function mapContent(
  columns: ContentColumn[],
  change: (entry: ContentEntry) => Omit<ExportedEntry, 'columns'>,
): ExportedColumn[] {
  return columns.map(({ title, marksDone, entries }) => ({
    title,
    marksDone,
    entries: entries.map((entry) => ({
      ...change(entry),
      ...(entry.columns && { columns: mapContent(entry.columns, change) }),
    })),
  }));
}
