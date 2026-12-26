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
import { ROOT_BOARD_ID, withTransaction } from './db.js';
import { getPublicSettings, updateSettings } from './settings.js';
import { collectReferencedUploads, getUploadsDir, UPLOAD_FILENAME_RE } from './uploads.js';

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
  created_at: z.string(),
  updated_at: z.string(),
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
    })
    .optional(),
  entries: z.array(exportEntrySchema).min(1),
  columns: z.array(exportColumnSchema),
  templates: z.array(exportTemplateSchema).default([]),
  labels: z.array(exportLabelSchema).default([]),
  entry_labels: z
    .array(z.object({ entry_id: z.string().min(1), label_id: z.string().min(1) }))
    .default([]),
  /** Image files as base64. Absent in older exports. */
  uploads: z
    .array(z.object({ name: z.string().regex(UPLOAD_FILENAME_RE), data: z.string() }))
    .default([]),
});

type ParsedWorkspace = z.infer<typeof workspaceExportSchema>;
export type WorkspaceExport = Omit<ParsedWorkspace, 'uploads'>;

export function exportWorkspace(db: DatabaseSync): WorkspaceExport {
  const entries = db
    .prepare('SELECT * FROM entries ORDER BY created_at ASC, id ASC')
    .all() as unknown as WorkspaceExport['entries'];
  const columns = db
    .prepare('SELECT * FROM columns ORDER BY board_id ASC, position ASC, id ASC')
    .all() as unknown as WorkspaceExport['columns'];
  const templates = db
    .prepare('SELECT * FROM templates ORDER BY created_at ASC, id ASC')
    .all() as unknown as WorkspaceExport['templates'];
  const labels = db
    .prepare('SELECT id, name, color, created_at FROM labels ORDER BY name ASC')
    .all() as unknown as WorkspaceExport['labels'];
  const entryLabels = db
    .prepare('SELECT entry_id, label_id FROM entry_labels')
    .all() as unknown as WorkspaceExport['entry_labels'];

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: getPublicSettings(db),
    entries,
    columns,
    templates,
    labels,
    entry_labels: entryLabels,
  };
}

/** Yields the export as JSON text, adding one image at a time so memory use stays low. */
export async function* streamWorkspaceExport(
  db: DatabaseSync,
  dir = getUploadsDir(),
): AsyncGenerator<string> {
  const json = JSON.stringify(exportWorkspace(db));
  yield `${json.slice(0, -1)},"uploads":[`;
  let separator = '';
  for (const name of [...collectReferencedUploads(db, { includeTrash: false })].sort()) {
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

/** Writes images from an export. Existing files are kept, since names are unique IDs. */
export async function writeImportedUploads(
  uploads: ParsedWorkspace['uploads'],
  dir = getUploadsDir(),
): Promise<number> {
  if (uploads.length === 0) return 0;
  await fs.mkdir(dir, { recursive: true });
  let written = 0;
  for (const upload of uploads) {
    try {
      await fs.writeFile(
        path.join(dir, upload.name.toLowerCase()),
        Buffer.from(upload.data, 'base64'),
        { flag: 'wx' },
      );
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

  return data;
}

/** Replaces the workspace. Account, API token and trash are left alone. */
export function importWorkspace(
  db: DatabaseSync,
  rawPayload: unknown,
): { entries: number; columns: number; templates: number } {
  return applyWorkspaceImport(db, parseWorkspaceExport(rawPayload));
}

export function applyWorkspaceImport(
  db: DatabaseSync,
  data: ParsedWorkspace,
): { entries: number; columns: number; templates: number } {
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    withTransaction(db, () => {
      db.exec('DELETE FROM entry_labels;');
      db.exec('DELETE FROM labels;');
      db.exec('DELETE FROM entries;');
      db.exec('DELETE FROM columns;');
      db.exec('DELETE FROM templates;');

      const insertEntry = db.prepare(
        `INSERT INTO entries (
           id, column_id, type, title, description, position,
           url, preview_image, site_name, embed_url, is_favorite,
           due_date, archived_at, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of data.entries) {
        insertEntry.run(
          e.id,
          e.column_id,
          e.type,
          e.title,
          e.description,
          e.position,
          e.type === 'link' ? (e.url ?? null) : null,
          e.type === 'link' ? (e.preview_image ?? null) : null,
          e.type === 'link' ? (e.site_name ?? null) : null,
          e.type === 'link' ? (e.embed_url ?? null) : null,
          e.is_favorite ? 1 : 0,
          e.due_date ?? null,
          e.id === ROOT_BOARD_ID ? null : (e.archived_at ?? null),
          e.revision ?? 1,
          e.created_at,
          e.updated_at,
        );
      }

      const insertColumn = db.prepare(
        `INSERT INTO columns (id, board_id, title, position, is_favorite, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const c of data.columns) {
        insertColumn.run(
          c.id,
          c.board_id,
          c.title,
          c.position,
          c.is_favorite ? 1 : 0,
          c.created_at,
          c.updated_at,
        );
      }

      const insertLabel = db.prepare(
        'INSERT INTO labels (id, name, color, created_at) VALUES (?, ?, ?, ?)',
      );
      for (const l of data.labels) insertLabel.run(l.id, l.name, l.color, l.created_at);
      const insertEntryLabel = db.prepare(
        'INSERT OR IGNORE INTO entry_labels (entry_id, label_id) VALUES (?, ?)',
      );
      for (const l of data.entry_labels) insertEntryLabel.run(l.entry_id, l.label_id);

      const insertTemplate = db.prepare(
        `INSERT INTO templates (id, name, description, columns_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const t of data.templates) {
        insertTemplate.run(t.id, t.name, t.description, t.columns_json, t.created_at, t.updated_at);
      }

      if (data.settings) {
        updateSettings(db, data.settings);
      }

      // Mark starter template flag so restart won't re-seed defaults over imported empty templates
      db.prepare(
        `INSERT INTO app_meta (key, value) VALUES ('seeded_default_template', '1')
         ON CONFLICT(key) DO UPDATE SET value = '1'`,
      ).run();
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return {
    entries: data.entries.length,
    columns: data.columns.length,
    templates: data.templates.length,
  };
}
