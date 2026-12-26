import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { BoardTemplate } from '#lib/types.js';
import { requireEntry, type Actor } from './access.js';
import { parseTemplateColumns } from './boards.js';
import { DomainError } from './errors.js';
import { notifyEveryone } from './events.js';

interface RawTemplateRow {
  id: string;
  user_id: number;
  name: string;
  description: string;
  columns_json: string;
  is_shared: number;
  created_at: string;
  updated_at: string;
  username: string;
  display_name: string;
}

const SELECT_TEMPLATES = `SELECT t.*, u.username, u.display_name
  FROM templates t JOIN users u ON u.id = t.user_id`;

function mapTemplate(actor: Actor, row: RawTemplateRow): BoardTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    columns: parseTemplateColumns(row.columns_json),
    isShared: Boolean(row.is_shared),
    owner:
      row.user_id === actor.id
        ? null
        : { id: row.user_id, username: row.username, displayName: row.display_name },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Lists the user's own templates, followed by those other people offer to everyone. */
export function listTemplates(db: DatabaseSync, actor: Actor): BoardTemplate[] {
  const rows = db
    .prepare(
      `${SELECT_TEMPLATES} WHERE t.user_id = ? OR t.is_shared = 1
       ORDER BY t.user_id != ?, t.created_at ASC, t.name ASC`,
    )
    .all(actor.id, actor.id) as unknown as RawTemplateRow[];
  return rows.map((row) => mapTemplate(actor, row));
}

/** Private templates of other users do not exist for anyone else, admins included. */
export function getTemplate(db: DatabaseSync, actor: Actor, templateId: string): BoardTemplate {
  const row = db
    .prepare(`${SELECT_TEMPLATES} WHERE t.id = ? AND (t.user_id = ? OR t.is_shared = 1)`)
    .get(templateId, actor.id) as unknown as RawTemplateRow | undefined;
  if (!row) {
    throw new DomainError(404, 'Template not found');
  }
  return mapTemplate(actor, row);
}

export function countSharedTemplates(db: DatabaseSync, userId: number): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM templates WHERE user_id = ? AND is_shared = 1')
    .get(userId) as { n: number };
  return Number(row.n);
}

export function createTemplateFromBoard(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  input: { name: string; description?: string; isShared?: boolean },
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
    `INSERT INTO templates (id, user_id, name, description, columns_json, is_shared)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    actor.id,
    input.name.trim(),
    input.description ?? '',
    JSON.stringify(columnTitles),
    input.isShared ? 1 : 0,
  );
  if (input.isShared) notifyEveryone(db);

  return getTemplate(db, actor, id);
}

/** Offers a template to all users or takes that back. Boards made from it stay as they are. */
export function updateTemplate(
  db: DatabaseSync,
  actor: Actor,
  templateId: string,
  input: { isShared: boolean },
): BoardTemplate {
  const template = getTemplate(db, actor, templateId);
  if (template.owner) {
    throw new DomainError(403, 'Only the person who saved this template can change it');
  }
  if (template.isShared !== input.isShared) {
    db.prepare(`UPDATE templates SET is_shared = ?, updated_at = datetime('now') WHERE id = ?`).run(
      input.isShared ? 1 : 0,
      templateId,
    );
    notifyEveryone(db);
  }
  return getTemplate(db, actor, templateId);
}

/** Admins can also delete templates that others offer to everyone. */
export function deleteTemplate(
  db: DatabaseSync,
  actor: Actor,
  templateId: string,
  options: { isAdmin?: boolean } = {},
): void {
  const template = getTemplate(db, actor, templateId);
  if (template.owner && !options.isAdmin) {
    throw new DomainError(403, 'Only the person who saved this template or an admin can delete it');
  }
  db.prepare('DELETE FROM templates WHERE id = ?').run(templateId);
  if (template.isShared) notifyEveryone(db);
}
