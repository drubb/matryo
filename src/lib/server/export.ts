import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  dueDateSchema,
  httpUrlSchema,
  isAllowedEmbedUrl,
  LABEL_COLORS,
  previewImageSchema,
} from '#lib/types.js';
import { DomainError } from './errors.js';
import { ownBoardsParams, ROOT_BOARD_ID, toApiId, VISIBLE_BOARDS, type Actor } from './access.js';
import { withTransaction } from './db.js';
import { notifyEveryone, notifyOwnBoards } from './events.js';
import { getPublicSettings, updateSettings } from './settings.js';
import { countSharedTemplates } from './templates.js';
import { canReadUpload, registerUpload, syncEntryUploads } from './upload-access.js';
import { renameUploadRefs, UPLOAD_FILENAME_RE, uploadNamesIn } from './upload-refs.js';
import { getUploadsDir } from './uploads.js';

const exportColumnSchema = z.object({
  id: z.string().min(1),
  board_id: z.string().min(1),
  title: z.string().min(1).max(120),
  position: z.number().int().min(0),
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
  archived_at: z.string().nullable().optional(),
  revision: z.number().int().min(1).optional(),
  is_favorite: z.number().int().min(0).max(1).default(0),
  is_assigned: z.number().int().min(0).max(1).default(0),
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
  created_at: z.string(),
  updated_at: z.string(),
});

export const workspaceExportSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().optional(),
  settings: z
    .object({
      fontSize: z.enum(['small', 'medium', 'large']).optional(),
      cardLayout: z.enum(['minimal', 'standard', 'detailed']).optional(),
      singleKeyShortcuts: z.boolean().optional(),
    })
    .optional(),
  entries: z.array(exportEntrySchema).min(1),
  columns: z.array(exportColumnSchema),
  templates: z.array(exportTemplateSchema).default([]),
  labels: z.array(exportLabelSchema).default([]),
  entry_labels: z
    .array(z.object({ entry_id: z.string().min(1), label_id: z.string().min(1) }))
    .default([]),
  /** Absent in older exports. */
  comments: z.array(exportCommentSchema).default([]),
  /** Image files as base64. Absent in older exports. */
  uploads: z
    .array(z.object({ name: z.string().regex(UPLOAD_FILENAME_RE), data: z.string() }))
    .default([]),
});

type ParsedWorkspace = z.infer<typeof workspaceExportSchema>;
export type WorkspaceExport = Omit<ParsedWorkspace, 'uploads'>;

/** Reads everything below the user's Home. Boards that others share with them are left out. */
export function exportWorkspace(db: DatabaseSync, actor: Actor): WorkspaceExport {
  const own = ownBoardsParams(actor);
  const OWN_ENTRIES = `SELECT e.id FROM entries e LEFT JOIN columns c ON c.id = e.column_id
    WHERE e.id IN (SELECT id FROM visible_boards) OR c.board_id IN (SELECT id FROM visible_boards)`;
  const entries = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.*, EXISTS (
         SELECT 1 FROM favorite_entries f WHERE f.user_id = ? AND f.entry_id = e.id) AS is_favorite,
       EXISTS (
         SELECT 1 FROM entry_assignees a WHERE a.user_id = ? AND a.entry_id = e.id) AS is_assigned
       FROM entries e WHERE e.id IN (${OWN_ENTRIES})
       ORDER BY e.created_at ASC, e.id ASC`,
    )
    .all(...own, actor.id, actor.id) as unknown as WorkspaceExport['entries'];
  const columns = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT c.*, EXISTS (
         SELECT 1 FROM favorite_columns f WHERE f.user_id = ? AND f.column_id = c.id) AS is_favorite
       FROM columns c WHERE c.board_id IN (SELECT id FROM visible_boards)
       ORDER BY c.board_id ASC, c.position ASC, c.id ASC`,
    )
    .all(...own, actor.id) as unknown as WorkspaceExport['columns'];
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

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: getPublicSettings(db, actor),
    entries: entries.map((e) => ({ ...e, id: toApiId(actor, e.id) })),
    columns: columns.map((c) => ({ ...c, board_id: toApiId(actor, c.board_id) })),
    templates,
    labels,
    entry_labels: entryLabels,
    comments,
  };
}

/** Yields the export as JSON text, adding one image at a time so memory use stays low. */
export async function* streamWorkspaceExport(
  db: DatabaseSync,
  actor: Actor,
  dir = getUploadsDir(),
): AsyncGenerator<string> {
  const workspace = exportWorkspace(db, actor);
  const names = new Set<string>();
  for (const e of workspace.entries) {
    for (const name of uploadNamesIn(e.description, e.preview_image)) {
      if (canReadUpload(db, actor, name)) names.add(name);
    }
  }
  const json = JSON.stringify(workspace);
  yield `${json.slice(0, -1)},"uploads":[`;
  let separator = '';
  for (const name of [...names].sort()) {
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

/**
 * Picks the file names for images from an export. A name keeps its file if the user can read it
 * already or if it is free. Otherwise the image gets a new name, since an import must neither
 * unlock nor replace files of other users.
 */
export function planImportedUploads(
  db: DatabaseSync,
  actor: Actor,
  uploads: ParsedWorkspace['uploads'],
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
  uploads: ParsedWorkspace['uploads'],
  names: ReadonlyMap<string, string>,
  dir = getUploadsDir(),
): Promise<number> {
  if (uploads.length === 0) return 0;
  await fs.mkdir(dir, { recursive: true });
  let written = 0;
  for (const upload of uploads) {
    try {
      const name = names.get(upload.name.toLowerCase())!;
      await fs.writeFile(path.join(dir, name), Buffer.from(upload.data, 'base64'), { flag: 'wx' });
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
    throw new DomainError(400, `Invalid export file: ${issue?.message ?? 'schema mismatch'}`);
  }
  const data = parsed.data;

  // Integrity checks before modifying database
  const rootEntry = data.entries.find((e) => e.id === ROOT_BOARD_ID);
  if (!rootEntry || rootEntry.type !== 'board' || rootEntry.column_id !== null) {
    throw new DomainError(400, 'Invalid export file: missing valid root board');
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
    throw new DomainError(400, 'Invalid export file: duplicate labels');
  }
  for (const link of data.entry_labels) {
    if (!entryById.has(link.entry_id) || !labelIds.has(link.label_id)) {
      throw new DomainError(400, 'Invalid export file: label assigned to a missing entry');
    }
  }
  for (const comment of data.comments) {
    const type = entryById.get(comment.entry_id)?.type;
    if (type !== 'card' && type !== 'link') {
      throw new DomainError(400, 'Invalid export file: comment on a missing card or link');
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

export function applyWorkspaceImport(
  db: DatabaseSync,
  actor: Actor,
  data: ParsedWorkspace,
  uploadNames: ReadonlyMap<string, string>,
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
      `UPDATE entries SET title = ?, description = ?, due_date = ?, revision = revision + 1,
         created_at = ?, updated_at = ? WHERE id = ?`,
    ).run(
      home.title,
      renameUploadRefs(home.description, uploadNames),
      home.due_date ?? null,
      home.created_at,
      home.updated_at,
      actor.rootBoardId,
    );

    const insertEntry = db.prepare(
      `INSERT INTO entries (
         id, column_id, type, title, description, position,
         url, preview_image, site_name, embed_url,
         due_date, archived_at, revision, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        e.archived_at ?? null,
        e.revision ?? 1,
        e.created_at,
        e.updated_at,
      );
    }

    const insertColumn = db.prepare(
      `INSERT INTO columns (id, board_id, title, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const c of data.columns) {
      insertColumn.run(
        columnId(c.id),
        entryId(c.board_id),
        c.title,
        c.position,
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
