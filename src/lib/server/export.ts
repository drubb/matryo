import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { LABEL_COLORS } from '#lib/types.js';
import { MAX_VOTES } from '#lib/voting.js';
import { cleanFileName, getFilesDir, maxAttachmentBytes } from './attachments.js';
import {
  entriesIn,
  exportedColumnsSchema,
  mapContent,
  type ContentColumn,
  type ExportedColumn,
} from './content.js';
import { DomainError } from './errors.js';
import { ownBoardsParams, ROOT_BOARD_ID, toApiId, VISIBLE_BOARDS, type Actor } from './access.js';
import { withTransaction } from './db.js';
import { notifyEveryone, notifyOwnBoards } from './events.js';
import {
  dueDateSchema,
  httpUrlSchema,
  isAllowedEmbedUrl,
  previewImageSchema,
  updateSettingsSchema,
} from './schemas.js';
import { getPublicSettings, updateSettings } from './settings.js';
import { countSharedTemplates, readTemplateContents, storeTemplateContent } from './templates.js';
import { canReadUpload, registerUpload, syncEntryUploads } from './upload-access.js';
import { renameUploadRefs, UPLOAD_FILENAME_RE, uploadNamesIn } from './upload-refs.js';
import { getUploadsDir } from './uploads.js';
import { writeZip, type ZipItem, type ZipReader } from './zip.js';

/** How much a compressed file in an import may unpack to. */
const MAX_JSON_BYTES = 256 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

const exportColumnSchema = z.object({
  id: z.string().min(1),
  board_id: z.string().min(1),
  title: z.string().min(1).max(120),
  position: z.number().int().min(0),
  /** Absent in older exports. */
  marks_done: z.number().int().min(0).max(1).default(0),
  is_favorite: z.number().int().min(0).max(1).default(0),
  created_at: z.string(),
  updated_at: z.string(),
});

const exportEntrySchema = z.object({
  id: z.string().min(1),
  column_id: z.string().min(1).nullable(),
  type: z.enum(['card', 'board', 'link', 'collection']),
  title: z.string().min(1).max(200),
  description: z.string().max(50000).default(''),
  position: z.number().int().min(0),
  url: httpUrlSchema.nullable().optional(),
  preview_image: previewImageSchema.nullable().optional(),
  site_name: z.string().nullable().optional(),
  embed_url: z.string().nullable().optional(),
  due_date: dueDateSchema.nullable().optional(),
  done_at: z.string().nullable().optional(),
  archived_at: z.string().nullable().optional(),
  revision: z.number().int().min(1).optional(),
  is_favorite: z.number().int().min(0).max(1).default(0),
  is_assigned: z.number().int().min(0).max(1).default(0),
  /** Rules of a board for votes. Absent in older exports, like the votes themselves. */
  votes_on: z.number().int().min(0).max(1).default(0),
  vote_limit: z.number().int().min(1).max(MAX_VOTES).nullable().default(null),
  votes_stack: z.number().int().min(0).max(1).default(0),
  /** Votes from the person who exported it. */
  own_votes: z.number().int().min(0).max(MAX_VOTES).default(0),
  created_at: z.string(),
  updated_at: z.string(),
});

const exportCommentSchema = z.object({
  entry_id: z.string().min(1),
  /** Whether the person who exported it wrote the comment. */
  is_own: z.number().int().min(0).max(1),
  author: z.string().max(80),
  body: z.string().min(1).max(5000),
  created_at: z.string(),
  updated_at: z.string().nullable(),
});

const exportLabelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(40),
  color: z.enum(LABEL_COLORS),
  created_at: z.string(),
});

const exportTemplateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(''),
  columns_json: z.string(),
  /** The columns with everything in them. Absent for templates that only have columns. */
  content: exportedColumnsSchema.optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

const exportAttachmentSchema = z.object({
  entry_id: z.string().min(1),
  /** Entries can share a file, so several of these can have the same path in the ZIP file. */
  path: z.string().min(1).max(1000),
  name: z.string().min(1).max(500),
  created_at: z.string(),
});

export const workspaceExportSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().optional(),
  settings: updateSettingsSchema.optional(),
  entries: z.array(exportEntrySchema).min(1),
  columns: z.array(exportColumnSchema),
  templates: z.array(exportTemplateSchema).default([]),
  labels: z.array(exportLabelSchema).default([]),
  entry_labels: z
    .array(z.object({ entry_id: z.string().min(1), label_id: z.string().min(1) }))
    .default([]),
  /** Absent in older exports. */
  comments: z.array(exportCommentSchema).default([]),
  /** Only in ZIP files, which contain the files themselves. */
  attachments: z.array(exportAttachmentSchema).default([]),
  /** Image files as base64. Absent in older exports, and in ZIP files, where they are files. */
  uploads: z
    .array(z.object({ name: z.string().regex(UPLOAD_FILENAME_RE), data: z.string() }))
    .default([]),
});

type ParsedWorkspace = z.infer<typeof workspaceExportSchema>;
export type WorkspaceExport = Omit<ParsedWorkspace, 'uploads' | 'attachments'>;

/** Reads everything below the user's Home. Boards that others share with them are left out. */
export function exportWorkspace(
  db: DatabaseSync,
  actor: Actor,
  /** Returns where an attached file is in the ZIP file. JSON files have none. */
  pathOf?: (file: string, name: string) => string | undefined,
): WorkspaceExport {
  const own = ownBoardsParams(actor);
  const OWN_ENTRIES = `SELECT e.id FROM entries e LEFT JOIN columns c ON c.id = e.column_id
    WHERE e.id IN (SELECT id FROM visible_boards) OR c.board_id IN (SELECT id FROM visible_boards)`;
  const entries = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.*, EXISTS (
         SELECT 1 FROM favorite_entries f WHERE f.user_id = ? AND f.entry_id = e.id) AS is_favorite,
       EXISTS (
         SELECT 1 FROM entry_assignees a WHERE a.user_id = ? AND a.entry_id = e.id) AS is_assigned,
       COALESCE((SELECT v.count FROM entry_votes v WHERE v.user_id = ? AND v.entry_id = e.id), 0)
         AS own_votes
       FROM entries e WHERE e.id IN (${OWN_ENTRIES})
       ORDER BY e.created_at ASC, e.id ASC`,
    )
    .all(...own, actor.id, actor.id, actor.id) as unknown as WorkspaceExport['entries'];
  const columns = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT c.*, EXISTS (
         SELECT 1 FROM favorite_columns f WHERE f.user_id = ? AND f.column_id = c.id) AS is_favorite
       FROM columns c WHERE c.board_id IN (SELECT id FROM visible_boards)
       ORDER BY c.board_id ASC, c.position ASC, c.id ASC`,
    )
    .all(...own, actor.id) as unknown as WorkspaceExport['columns'];
  const contents = readTemplateContents(db, actor.id);
  const templates = db
    .prepare(
      `SELECT id, name, description, columns_json, created_at, updated_at FROM templates
       WHERE user_id = ? ORDER BY created_at ASC, id ASC`,
    )
    .all(actor.id) as unknown as WorkspaceExport['templates'];
  const labels = db
    .prepare('SELECT id, name, color, created_at FROM labels WHERE user_id = ? ORDER BY name ASC')
    .all(actor.id) as unknown as WorkspaceExport['labels'];
  const entryLabels = db
    .prepare(
      `SELECT el.entry_id, el.label_id
       FROM entry_labels el JOIN labels l ON l.id = el.label_id WHERE l.user_id = ?`,
    )
    .all(actor.id) as unknown as WorkspaceExport['entry_labels'];

  const comments = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT co.entry_id, co.user_id IS ? AS is_own,
         COALESCE(NULLIF(u.display_name, ''), u.username, co.author_name) AS author,
         co.body, co.created_at, co.updated_at
       FROM comments co
       JOIN entries e ON e.id = co.entry_id
       JOIN columns c ON c.id = e.column_id
       LEFT JOIN users u ON u.id = co.user_id
       WHERE c.board_id IN (SELECT id FROM visible_boards)
       ORDER BY co.created_at ASC, co.rowid ASC`,
    )
    .all(...own, actor.id) as unknown as WorkspaceExport['comments'];

  // Without votes of others, creators, the inbox, and public links. Imported boards are private, so
  // nobody else is involved.
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: getPublicSettings(db, actor),
    entries: entries.map((e) => ({ ...e, id: toApiId(actor, e.id), created_by: undefined })),
    columns: columns.map((c) => ({ ...c, board_id: toApiId(actor, c.board_id) })),
    templates: templates.map((t) => {
      const columns = contents.get(t.id);
      return columns ? { ...t, content: exportContent(columns, pathOf) } : t;
    }),
    labels,
    entry_labels: entryLabels,
    comments,
  };
}

const exportContent = (
  columns: ContentColumn[],
  pathOf: (file: string, name: string) => string | undefined = () => undefined,
): ExportedColumn[] =>
  mapContent(columns, (entry) => {
    const files = (entry.attachments ?? []).flatMap(({ file, name }) => {
      const path = pathOf(file, name);
      return path ? [{ path, name }] : [];
    });
    return {
      type: entry.type,
      title: entry.title,
      description: entry.description,
      url: entry.url,
      previewImage: entry.previewImage,
      siteName: entry.siteName,
      embedUrl: entry.embedUrl,
      labels: entry.labels,
      voting: entry.voting,
      attachments: files.length > 0 ? files : undefined,
    };
  });

/** Lists the images that own entries and templates use, as far as the user can read them. */
function imagesOf(db: DatabaseSync, actor: Actor, workspace: WorkspaceExport): string[] {
  const names = new Set<string>();
  for (const e of workspace.entries) {
    for (const name of uploadNamesIn(e.description, e.preview_image)) {
      if (canReadUpload(db, actor, name)) names.add(name);
    }
  }
  for (const columns of readTemplateContents(db, actor.id).values()) {
    for (const entry of entriesIn(columns)) for (const name of entry.uploads ?? []) names.add(name);
  }
  return [...names].sort();
}

/** Yields the export as JSON text, adding one image at a time so memory use stays low. */
export async function* streamWorkspaceExport(
  db: DatabaseSync,
  actor: Actor,
  dir = getUploadsDir(),
): AsyncGenerator<string> {
  const workspace = exportWorkspace(db, actor);
  const json = JSON.stringify(workspace);
  yield `${json.slice(0, -1)},"uploads":[`;
  let separator = '';
  for (const name of imagesOf(db, actor, workspace)) {
    let data: string;
    try {
      data = await fs.readFile(path.join(dir, name), 'base64');
    } catch {
      continue; // Referenced file is missing, so there is nothing to export.
    }
    yield `${separator}{"name":"${name}","data":"${data}"}`;
    separator = ',';
  }
  yield ']}';
}

const JSON_IN_ZIP = 'matryo.json';
const IMAGES_IN_ZIP = 'images/';

/** Yields the export as a ZIP file with the data, images, and attached files. */
export async function* streamZipExport(
  db: DatabaseSync,
  actor: Actor,
  dir = getUploadsDir(),
): AsyncGenerator<Buffer> {
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT a.entry_id, a.file, a.name, a.created_at
       FROM attachments a
       JOIN entries e ON e.id = a.entry_id
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id IN (SELECT id FROM visible_boards) AND a.deleted_at IS NULL
       ORDER BY a.created_at ASC, a.rowid ASC`,
    )
    .all(...ownBoardsParams(actor)) as Array<{
    entry_id: string;
    file: string;
    name: string;
    created_at: string;
  }>;

  // Every file has a folder of its own, so files with the same name do not get in each other's way.
  const files = new Map<string, { source: string; name: string }>();
  /** One that is missing on the disk cannot be exported. */
  const pathOf = (file: string, name: string): string | undefined => {
    const source = path.join(dir, 'files', file);
    if (!files.has(file) && existsSync(source)) {
      files.set(file, { source, name: `files/${file}/${name}` });
    }
    return files.get(file)?.name;
  };
  const attachments = rows.flatMap(({ entry_id, file, name, created_at }) => {
    const target = pathOf(file, name);
    return target ? [{ entry_id, path: target, name, created_at }] : [];
  });
  const workspace = exportWorkspace(db, actor, pathOf);

  const items: ZipItem[] = [
    { name: JSON_IN_ZIP, content: Buffer.from(JSON.stringify({ ...workspace, attachments })) },
  ];
  for (const name of imagesOf(db, actor, workspace)) {
    const source = path.join(dir, name);
    if (existsSync(source)) items.push({ name: IMAGES_IN_ZIP + name, content: { path: source } });
  }
  for (const { source, name } of files.values()) items.push({ name, content: { path: source } });
  yield* writeZip(items);
}

/** Lists the attached files of all entries and templates in an export. */
export const filesInExport = (data: ParsedWorkspace): Array<{ path: string; name: string }> => [
  ...data.attachments,
  ...data.templates.flatMap((t) =>
    [...entriesIn(t.content ?? [])].flatMap((entry) => entry.attachments ?? []),
  ),
];

/** Reads the data of a ZIP export, which can be in a folder if somebody has packed it again. */
export async function readZipExport(
  zip: ZipReader,
): Promise<{ data: ParsedWorkspace; images: ImportedImage[]; folder: string }> {
  const file = zip.names
    .filter((name) => name === JSON_IN_ZIP || /^[^/]+\/matryo\.json$/.test(name))
    .toSorted((a, b) => a.length - b.length)
    .at(0);
  if (file === undefined) throw new DomainError(400, m.this_zip_file_is_not_an_export());
  let raw: unknown;
  try {
    raw = JSON.parse((await zip.read(file, MAX_JSON_BYTES)).toString('utf8'));
  } catch (err) {
    if (err instanceof DomainError) throw err;
    throw new DomainError(400, m.invalid_export_file_damaged_data());
  }
  const folder = file.slice(0, -JSON_IN_ZIP.length);
  const data = parseWorkspaceExport(raw);
  const maxBytes = maxAttachmentBytes();
  for (const { path: file, name } of filesInExport(data)) {
    if (!zip.has(folder + file)) {
      throw new DomainError(400, m.invalid_export_file_name_is_missing({ name }));
    }
    if (zip.sizeOf(folder + file) > maxBytes) {
      const limit = Math.floor(maxBytes / 1024 / 1024);
      throw new DomainError(413, m.name_is_larger_than_this_server_allows({ name, limit }));
    }
  }
  const images = zip.names.flatMap((name) => {
    const image = name.startsWith(folder + IMAGES_IN_ZIP) ? path.posix.basename(name) : '';
    return UPLOAD_FILENAME_RE.test(image)
      ? [{ name: image, read: () => zip.read(name, MAX_IMAGE_BYTES) }]
      : [];
  });
  return { data, images, folder };
}

/** Writes attached files from a ZIP export under new names, which are returned by their path. */
export async function writeImportedFiles(
  zip: ZipReader,
  folder: string,
  attachments: Array<{ path: string }>,
  dir = getFilesDir(),
): Promise<Map<string, ImportedFile>> {
  const files = new Map<string, ImportedFile>();
  const maxBytes = maxAttachmentBytes();
  await fs.mkdir(dir, { recursive: true });
  for (const { path: file } of attachments) {
    if (files.has(file)) continue;
    const name = crypto.randomUUID();
    await zip.extract(folder + file, path.join(dir, name), maxBytes);
    files.set(file, { name, size: zip.sizeOf(folder + file) });
  }
  return files;
}

interface ImportedFile {
  name: string;
  size: number;
}

/** An image from an export of either kind. */
export interface ImportedImage {
  name: string;
  read: () => Buffer | Promise<Buffer>;
}

export const imagesInJson = (data: ParsedWorkspace): ImportedImage[] =>
  data.uploads.map((u) => ({ name: u.name, read: () => Buffer.from(u.data, 'base64') }));

/**
 * Picks the file names for images from an export. A name keeps its file if the user can read it
 * already or if it is free. Otherwise the image gets a new name, since an import must neither
 * unlock nor replace files of other users.
 */
export function planImportedUploads(
  db: DatabaseSync,
  actor: Actor,
  uploads: Array<{ name: string }>,
  dir = getUploadsDir(),
): Map<string, string> {
  const known = db.prepare('SELECT 1 AS hit FROM uploads WHERE filename = ?');
  const names = new Map<string, string>();
  for (const upload of uploads) {
    const name = upload.name.toLowerCase();
    const isFree = !known.get(name) && !existsSync(path.join(dir, name));
    const keep = isFree || canReadUpload(db, actor, name);
    names.set(name, keep ? name : `${crypto.randomUUID()}${path.extname(name)}`);
  }
  return names;
}

/** Writes images from an export under the planned names. Existing files are kept. */
export async function writeImportedUploads(
  uploads: ImportedImage[],
  names: ReadonlyMap<string, string>,
  dir = getUploadsDir(),
): Promise<number> {
  if (uploads.length === 0) return 0;
  await fs.mkdir(dir, { recursive: true });
  let written = 0;
  for (const upload of uploads) {
    try {
      const name = names.get(upload.name.toLowerCase())!;
      await fs.writeFile(path.join(dir, name), await upload.read(), { flag: 'wx' });
      written++;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  return written;
}

/** Validates an export file without touching the database. */
export function parseWorkspaceExport(rawPayload: unknown): ParsedWorkspace {
  const parsed = workspaceExportSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new DomainError(
      400,
      m.invalid_export_file({ reason: issue?.message ?? 'schema mismatch' }),
    );
  }
  const data = parsed.data;

  // Integrity checks before modifying database
  const rootEntry = data.entries.find((e) => e.id === ROOT_BOARD_ID);
  if (
    !rootEntry ||
    (rootEntry.type !== 'board' && rootEntry.type !== 'collection') ||
    rootEntry.column_id !== null
  ) {
    throw new DomainError(400, m.invalid_export_file_missing_valid_root_board());
  }

  const entryById = new Map<string, (typeof data.entries)[number]>();
  for (const e of data.entries) {
    if (entryById.has(e.id)) {
      throw new DomainError(400, `Duplicate entry ID: ${e.id}`);
    }
    entryById.set(e.id, e);
    if (e.id !== ROOT_BOARD_ID && !e.column_id) {
      throw new DomainError(400, `Entry ${e.id} is missing column_id`);
    }
    if (e.type === 'link' && !e.url) {
      throw new DomainError(400, `Link entry ${e.id} is missing url`);
    }
    if (e.embed_url && !isAllowedEmbedUrl(e.embed_url)) {
      throw new DomainError(400, `Entry ${e.id} has disallowed embed_url`);
    }
  }

  const columnIds = new Set<string>();
  const columnsByBoard = new Map<string, string[]>();
  for (const c of data.columns) {
    if (columnIds.has(c.id)) {
      throw new DomainError(400, `Duplicate column ID: ${c.id}`);
    }
    const owner = entryById.get(c.board_id);
    if (!owner) {
      throw new DomainError(400, `Column ${c.id} references missing board ${c.board_id}`);
    }
    if (owner.type !== 'board' && owner.type !== 'collection') {
      throw new DomainError(
        400,
        `Column ${c.id} cannot belong to non-container entry ${c.board_id} (${owner.type})`,
      );
    }
    columnIds.add(c.id);
    const list = columnsByBoard.get(c.board_id) ?? [];
    list.push(c.id);
    columnsByBoard.set(c.board_id, list);
  }

  for (const e of data.entries) {
    if (e.column_id && !columnIds.has(e.column_id)) {
      throw new DomainError(400, `Entry ${e.id} references missing column ${e.column_id}`);
    }
    if (e.type === 'collection') {
      const colCount = columnsByBoard.get(e.id)?.length ?? 0;
      if (colCount !== 1) {
        throw new DomainError(
          400,
          `Collection ${e.id} must have exactly 1 internal column (found ${colCount})`,
        );
      }
    }
  }

  // Verify tree reachability from root to reject cycles and orphaned entries
  const entriesByColumn = new Map<string, string[]>();
  for (const e of data.entries) {
    if (!e.column_id) continue;
    const list = entriesByColumn.get(e.column_id) ?? [];
    list.push(e.id);
    entriesByColumn.set(e.column_id, list);
  }

  const reachable = new Set<string>([ROOT_BOARD_ID]);
  const queue: string[] = [ROOT_BOARD_ID];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const currentEntry = entryById.get(currentId);
    if (!currentEntry || (currentEntry.type !== 'board' && currentEntry.type !== 'collection')) {
      continue;
    }
    for (const colId of columnsByBoard.get(currentId) ?? []) {
      for (const childId of entriesByColumn.get(colId) ?? []) {
        if (reachable.has(childId)) {
          throw new DomainError(400, `Import contains a cycle involving entry ${childId}`);
        }
        reachable.add(childId);
        queue.push(childId);
      }
    }
  }

  if (reachable.size !== data.entries.length) {
    throw new DomainError(
      400,
      'Import contains unreachable or cyclic entries disconnected from the root board',
    );
  }

  const labelIds = new Set(data.labels.map((l) => l.id));
  const labelNames = new Set(data.labels.map((l) => l.name.toLowerCase()));
  if (labelIds.size !== data.labels.length || labelNames.size !== data.labels.length) {
    throw new DomainError(400, m.invalid_export_file_duplicate_labels());
  }
  for (const link of data.entry_labels) {
    if (!entryById.has(link.entry_id) || !labelIds.has(link.label_id)) {
      throw new DomainError(400, m.invalid_export_file_label_assigned_to_a());
    }
  }
  for (const comment of data.comments) {
    const type = entryById.get(comment.entry_id)?.type;
    if (type !== 'card' && type !== 'link') {
      throw new DomainError(400, m.invalid_export_file_comment_on_a_missing());
    }
  }

  for (const { entry_id } of data.attachments) {
    const type = entryById.get(entry_id)?.type;
    if (type !== 'card' && type !== 'link') {
      throw new DomainError(400, m.invalid_export_file_file_on_a_missing());
    }
  }

  return data;
}

export interface ImportSummary {
  entries: number;
  columns: number;
  templates: number;
}

/** Replaces the user's boards, labels and templates. Account, API token and trash stay. */
export function importWorkspace(
  db: DatabaseSync,
  actor: Actor,
  rawPayload: unknown,
): ImportSummary {
  const data = parseWorkspaceExport(rawPayload);
  return applyWorkspaceImport(db, actor, data, planImportedUploads(db, actor, data.uploads));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Keeps IDs from the export unless they are in use, for example by the user who exported it.
 * Only UUIDs are kept: IDs become part of API paths in the browsers of everyone who can see the
 * board, where one like `../admin/users/1` would lead to a different endpoint.
 */
function assignIds(db: DatabaseSync, table: string, ids: string[]): (id: string) => string {
  const taken = db.prepare(`SELECT 1 AS hit FROM ${table} WHERE id = ?`);
  const map = new Map(
    ids.map((id) => [id, UUID_RE.test(id) && !taken.get(id) ? id : crypto.randomUUID()]),
  );
  return (id) => map.get(id)!;
}

/** Files and images only become part of a template if the import brings them or allows them. */
function importContent(
  db: DatabaseSync,
  actor: Actor,
  columns: ExportedColumn[],
  uploadNames: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, ImportedFile>,
): ContentColumn[] {
  return columns.map(({ title, marksDone, entries }) => ({
    title,
    marksDone,
    entries: entries.map(({ attachments = [], columns: inner, ...entry }) => {
      const description = renameUploadRefs(entry.description, uploadNames);
      const previewImage = entry.previewImage && renameUploadRefs(entry.previewImage, uploadNames);
      return {
        ...entry,
        description,
        previewImage,
        uploads: [...uploadNamesIn(description, previewImage)].filter((name) =>
          canReadUpload(db, actor, name),
        ),
        attachments: attachments.flatMap(({ path: source, name }) => {
          const file = files.get(source);
          return file ? [{ file: file.name, name: cleanFileName(name), size: file.size }] : [];
        }),
        columns: inner && importContent(db, actor, inner, uploadNames, files),
      };
    }),
  }));
}

export function applyWorkspaceImport(
  db: DatabaseSync,
  actor: Actor,
  data: ParsedWorkspace,
  uploadNames: ReadonlyMap<string, string>,
  /** Attached files by their path in the ZIP file. JSON files have none. */
  files: ReadonlyMap<string, ImportedFile> = new Map(),
): ImportSummary {
  return withTransaction(db, () => {
    // Entries and columns reference each other, so check foreign keys at commit instead.
    db.exec('PRAGMA defer_foreign_keys = ON;');
    notifyOwnBoards(db, actor);
    if (countSharedTemplates(db, actor.id) > 0) notifyEveryone(db);
    db.prepare('DELETE FROM labels WHERE user_id = ?').run(actor.id);
    db.prepare('DELETE FROM templates WHERE user_id = ?').run(actor.id);
    db.prepare('DELETE FROM favorite_entries WHERE entry_id = ?').run(actor.rootBoardId);
    db.prepare('DELETE FROM entry_versions WHERE entry_id = ?').run(actor.rootBoardId);
    // Takes everything inside the columns along.
    db.prepare('DELETE FROM columns WHERE board_id = ?').run(actor.rootBoardId);

    const nested = data.entries.filter((e) => e.id !== ROOT_BOARD_ID);
    const nestedId = assignIds(
      db,
      'entries',
      nested.map((e) => e.id),
    );
    const entryId = (id: string) => (id === ROOT_BOARD_ID ? actor.rootBoardId : nestedId(id));
    const columnId = assignIds(
      db,
      'columns',
      data.columns.map((c) => c.id),
    );
    const labelId = assignIds(
      db,
      'labels',
      data.labels.map((l) => l.id),
    );
    const templateId = assignIds(
      db,
      'templates',
      data.templates.map((t) => t.id),
    );

    const home = data.entries.find((e) => e.id === ROOT_BOARD_ID)!;
    db.prepare(
      `UPDATE entries SET type = ?, title = ?, description = ?, due_date = ?, done_at = ?,
         revision = revision + 1,
         created_at = ?, updated_at = ?, votes_on = ?, vote_limit = ?, votes_stack = ?
       WHERE id = ?`,
    ).run(
      home.type,
      home.title,
      renameUploadRefs(home.description, uploadNames),
      home.due_date ?? null,
      home.done_at ?? null,
      home.created_at,
      home.updated_at,
      home.votes_on,
      home.vote_limit,
      home.votes_stack,
      actor.rootBoardId,
    );

    const insertEntry = db.prepare(
      `INSERT INTO entries (
         id, column_id, type, title, description, position,
         url, preview_image, site_name, embed_url,
         due_date, done_at, archived_at, revision, created_at, updated_at,
         votes_on, vote_limit, votes_stack
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const e of nested) {
      const isLink = e.type === 'link';
      insertEntry.run(
        entryId(e.id),
        columnId(e.column_id!),
        e.type,
        e.title,
        renameUploadRefs(e.description, uploadNames),
        e.position,
        isLink ? (e.url ?? null) : null,
        isLink && e.preview_image ? renameUploadRefs(e.preview_image, uploadNames) : null,
        isLink ? (e.site_name ?? null) : null,
        isLink ? (e.embed_url ?? null) : null,
        e.due_date ?? null,
        e.done_at ?? null,
        e.archived_at ?? null,
        e.revision ?? 1,
        e.created_at,
        e.updated_at,
        e.votes_on,
        e.vote_limit,
        e.votes_stack,
      );
    }

    const insertColumn = db.prepare(
      `INSERT INTO columns (id, board_id, title, position, marks_done, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of data.columns) {
      insertColumn.run(
        columnId(c.id),
        entryId(c.board_id),
        c.title,
        c.position,
        c.marks_done,
        c.created_at,
        c.updated_at,
      );
    }

    const favoriteEntry = db.prepare(
      'INSERT INTO favorite_entries (user_id, entry_id) VALUES (?, ?)',
    );
    for (const e of data.entries) if (e.is_favorite) favoriteEntry.run(actor.id, entryId(e.id));
    const assignEntry = db.prepare('INSERT INTO entry_assignees (user_id, entry_id) VALUES (?, ?)');
    for (const e of nested) if (e.is_assigned) assignEntry.run(actor.id, entryId(e.id));
    const addVotes = db.prepare(
      'INSERT INTO entry_votes (entry_id, user_id, count) VALUES (?, ?, ?)',
    );
    for (const e of nested) {
      const canHaveVotes = e.type === 'card' || e.type === 'link';
      if (e.own_votes > 0 && canHaveVotes) addVotes.run(entryId(e.id), actor.id, e.own_votes);
    }
    // Names from a file prove nothing, so comments of others are not linked to an account.
    const insertComment = db.prepare(
      `INSERT INTO comments (id, entry_id, user_id, author_name, body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of data.comments) {
      insertComment.run(
        crypto.randomUUID(),
        entryId(c.entry_id),
        c.is_own ? actor.id : null,
        c.is_own ? '' : c.author,
        c.body,
        c.created_at,
        c.updated_at,
      );
    }
    const insertAttachment = db.prepare(
      `INSERT INTO attachments (id, entry_id, file, name, size, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const a of data.attachments) {
      const file = files.get(a.path);
      if (!file) continue;
      insertAttachment.run(
        crypto.randomUUID(),
        entryId(a.entry_id),
        file.name,
        cleanFileName(a.name),
        file.size,
        a.created_at,
      );
    }
    const favoriteColumn = db.prepare(
      'INSERT INTO favorite_columns (user_id, column_id) VALUES (?, ?)',
    );
    for (const c of data.columns) if (c.is_favorite) favoriteColumn.run(actor.id, columnId(c.id));

    const insertLabel = db.prepare(
      'INSERT INTO labels (id, user_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const l of data.labels) {
      insertLabel.run(labelId(l.id), actor.id, l.name, l.color, l.created_at);
    }
    const insertEntryLabel = db.prepare(
      'INSERT OR IGNORE INTO entry_labels (entry_id, label_id) VALUES (?, ?)',
    );
    for (const l of data.entry_labels) {
      insertEntryLabel.run(entryId(l.entry_id), labelId(l.label_id));
    }

    const insertTemplate = db.prepare(
      `INSERT INTO templates (id, user_id, name, description, columns_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const t of data.templates) {
      insertTemplate.run(
        templateId(t.id),
        actor.id,
        t.name,
        t.description,
        t.columns_json,
        t.created_at,
        t.updated_at,
      );
    }

    for (const name of uploadNames.values()) registerUpload(db, name, actor.id);
    for (const { id, content } of data.templates) {
      if (content) {
        storeTemplateContent(
          db,
          templateId(id),
          importContent(db, actor, content, uploadNames, files),
        );
      }
    }
    for (const e of data.entries) {
      if (uploadNamesIn(e.description, e.preview_image).size > 0) {
        syncEntryUploads(db, actor, entryId(e.id));
      }
    }

    if (data.settings) updateSettings(db, actor, data.settings);

    return {
      entries: data.entries.length,
      columns: data.columns.length,
      templates: data.templates.length,
    };
  });
}
