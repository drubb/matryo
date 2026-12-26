import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { BoardTemplate } from '#lib/types.js';
import { requireEntry, type Actor } from './access.js';
import { parseTemplateColumns } from './boards.js';
import { DomainError } from './errors.js';

interface RawTemplateRow {
  id: string;
  name: string;
  description: string;
  columns_json: string;
  created_at: string;
  updated_at: string;
}

function mapTemplate(row: RawTemplateRow): BoardTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    columns: parseTemplateColumns(row.columns_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listTemplates(db: DatabaseSync, actor: Actor): BoardTemplate[] {
  const rows = db
    .prepare('SELECT * FROM templates WHERE user_id = ? ORDER BY created_at ASC, name ASC')
    .all(actor.id) as unknown as RawTemplateRow[];
  return rows.map(mapTemplate);
}

export function getTemplate(db: DatabaseSync, actor: Actor, templateId: string): BoardTemplate {
  const row = db
    .prepare('SELECT * FROM templates WHERE id = ? AND user_id = ?')
    .get(templateId, actor.id) as unknown as RawTemplateRow | undefined;
  if (!row) {
    throw new DomainError(404, 'Template not found');
  }
  return mapTemplate(row);
}

export function createTemplateFromBoard(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  input: { name: string; description?: string },
): BoardTemplate {
  const boardId = requireEntry(db, actor, apiBoardId, 'viewer', 'Board not found');
  const board = db
    .prepare(`SELECT id FROM entries WHERE id = ? AND type = 'board'`)
    .get(boardId) as { id: string } | undefined;
  if (!board) {
    throw new DomainError(404, 'Board not found');
  }

  const colRows = db
    .prepare('SELECT title FROM columns WHERE board_id = ? ORDER BY position ASC, created_at ASC')
    .all(boardId) as Array<{ title: string }>;
  const columnTitles = colRows.map((c) => c.title);

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO templates (id, user_id, name, description, columns_json) VALUES (?, ?, ?, ?, ?)`,
  ).run(id, actor.id, input.name.trim(), input.description ?? '', JSON.stringify(columnTitles));

  return getTemplate(db, actor, id);
}

export function deleteTemplate(db: DatabaseSync, actor: Actor, templateId: string): void {
  const res = db
    .prepare('DELETE FROM templates WHERE id = ? AND user_id = ?')
    .run(templateId, actor.id);
  if (Number(res.changes) === 0) {
    throw new DomainError(404, 'Template not found');
  }
}
