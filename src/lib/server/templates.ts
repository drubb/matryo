import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { BoardTemplate } from '#lib/types.js';
import { DomainError } from './boards.js';

interface RawTemplateRow {
  id: string;
  name: string;
  description: string;
  columns_json: string;
  created_at: string;
  updated_at: string;
}

function mapTemplate(row: RawTemplateRow): BoardTemplate {
  let columns: string[] = [];
  try {
    const parsed = JSON.parse(row.columns_json);
    if (Array.isArray(parsed)) {
      columns = parsed.filter((c): c is string => typeof c === 'string');
    }
  } catch {
    columns = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    columns,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listTemplates(db: DatabaseSync): BoardTemplate[] {
  const rows = db
    .prepare('SELECT * FROM templates ORDER BY created_at ASC, name ASC')
    .all() as unknown as RawTemplateRow[];
  return rows.map(mapTemplate);
}

export function getTemplate(db: DatabaseSync, templateId: string): BoardTemplate {
  const row = db
    .prepare('SELECT * FROM templates WHERE id = ?')
    .get(templateId) as unknown as RawTemplateRow | undefined;
  if (!row) {
    throw new DomainError(404, 'Template not found');
  }
  return mapTemplate(row);
}

export function createTemplateFromBoard(
  db: DatabaseSync,
  boardId: string,
  input: { name: string; description?: string },
): BoardTemplate {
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
    `INSERT INTO templates (id, name, description, columns_json) VALUES (?, ?, ?, ?)`,
  ).run(id, input.name.trim(), input.description ?? '', JSON.stringify(columnTitles));

  return getTemplate(db, id);
}

export function deleteTemplate(db: DatabaseSync, templateId: string): void {
  const res = db.prepare('DELETE FROM templates WHERE id = ?').run(templateId);
  if (Number(res.changes) === 0) {
    throw new DomainError(404, 'Template not found');
  }
}
