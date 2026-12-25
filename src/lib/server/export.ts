import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { isAllowedEmbedUrl } from '#lib/types.js';
import { DomainError } from './boards.js';
import { ROOT_BOARD_ID, withTransaction } from './db.js';
import { getPublicSettings, updateSettings } from './settings.js';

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
  url: z.string().nullable().optional(),
  preview_image: z.string().nullable().optional(),
  site_name: z.string().nullable().optional(),
  embed_url: z.string().nullable().optional(),
  is_favorite: z.number().int().min(0).max(1).default(0),
  created_at: z.string(),
  updated_at: z.string(),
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
});

export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;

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

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: getPublicSettings(db),
    entries,
    columns,
    templates,
  };
}

export function importWorkspace(
  db: DatabaseSync,
  rawPayload: unknown,
): { entries: number; columns: number; templates: number } {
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

  const entryIds = new Set<string>();
  for (const e of data.entries) {
    if (entryIds.has(e.id)) {
      throw new DomainError(400, `Duplicate entry ID: ${e.id}`);
    }
    entryIds.add(e.id);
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
  for (const c of data.columns) {
    if (columnIds.has(c.id)) {
      throw new DomainError(400, `Duplicate column ID: ${c.id}`);
    }
    if (!entryIds.has(c.board_id)) {
      throw new DomainError(400, `Column ${c.id} references missing board ${c.board_id}`);
    }
    columnIds.add(c.id);
  }

  for (const e of data.entries) {
    if (e.column_id && !columnIds.has(e.column_id)) {
      throw new DomainError(400, `Entry ${e.id} references missing column ${e.column_id}`);
    }
  }

  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    withTransaction(db, () => {
      db.exec('DELETE FROM entries;');
      db.exec('DELETE FROM columns;');
      db.exec('DELETE FROM templates;');

      const insertEntry = db.prepare(
        `INSERT INTO entries (
           id, column_id, type, title, description, position,
           url, preview_image, site_name, embed_url, is_favorite,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

      const insertTemplate = db.prepare(
        `INSERT INTO templates (id, name, description, columns_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const t of data.templates) {
        insertTemplate.run(
          t.id,
          t.name,
          t.description,
          t.columns_json,
          t.created_at,
          t.updated_at,
        );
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
