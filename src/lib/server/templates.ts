import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import type { BoardTemplate, BoardTemplateDetail, TemplateColumn } from '#lib/types.js';
import { uncheckTasks } from '#lib/markdown-summary.js';
import { requireEntry, type Actor } from './access.js';
import { getTemplateColumns } from './boards.js';
import { entriesIn, readBoardContent, type ContentColumn } from './content.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEveryone } from './events.js';
import type { updateTemplateSchema } from './schemas.js';
import { parseTemplateColumns, stringifyTemplateColumns, type NewColumn } from './workspace.js';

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
  entry_count: number;
}

const SELECT_TEMPLATES = `SELECT t.*, u.username, u.display_name, COALESCE(c.entry_count, 0) AS entry_count
  FROM templates t JOIN users u ON u.id = t.user_id
  LEFT JOIN template_contents c ON c.template_id = t.id`;

function mapTemplate(actor: Actor, row: RawTemplateRow): BoardTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    columns: parseTemplateColumns(row.columns_json).map(({ title }) => title),
    entryCount: Number(row.entry_count),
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
    throw new DomainError(404, m.template_not_found());
  }
  return mapTemplate(actor, row);
}

export function countSharedTemplates(db: DatabaseSync, userId: number): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM templates WHERE user_id = ? AND is_shared = 1')
    .get(userId) as { n: number };
  return Number(row.n);
}

/** Creates a template that only has columns. */
export function createTemplate(
  db: DatabaseSync,
  actor: Actor,
  input: { name: string; description?: string; columns: NewColumn[]; isShared?: boolean },
): BoardTemplate {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO templates (id, user_id, name, description, columns_json, is_shared)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    actor.id,
    input.name.trim(),
    input.description ?? '',
    stringifyTemplateColumns(input.columns),
    input.isShared ? 1 : 0,
  );
  if (input.isShared) notifyEveryone(db);
  return getTemplate(db, actor, id);
}

export function createTemplateFromBoard(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  input: { name: string; description?: string; includeEntries?: boolean; isShared?: boolean },
): BoardTemplate {
  const boardId = requireEntry(db, actor, apiBoardId, 'viewer', m.board_not_found());
  const board = db
    .prepare(`SELECT id FROM entries WHERE id = ? AND type = 'board'`)
    .get(boardId) as { id: string } | undefined;
  if (!board) {
    throw new DomainError(404, m.board_not_found());
  }

  const colRows = db
    .prepare(
      `SELECT title, marks_done FROM columns WHERE board_id = ?
       ORDER BY position ASC, created_at ASC`,
    )
    .all(boardId) as Array<{ title: string; marks_done: number }>;
  const columns = colRows.map((c) => ({ title: c.title, marksDone: Boolean(c.marks_done) }));

  return withTransaction(db, () => {
    const { id } = createTemplate(db, actor, { ...input, columns });
    if (input.includeEntries) {
      const content = readBoardContent(db, boardId);
      for (const entry of entriesIn(content)) {
        // A new board starts from the beginning.
        delete entry.dueDate;
        entry.description = uncheckTasks(entry.description);
      }
      storeTemplateContent(db, id, content);
    }
    return getTemplate(db, actor, id);
  });
}

export function storeTemplateContent(
  db: DatabaseSync,
  templateId: string,
  columns: ContentColumn[],
): void {
  const entryCount = [...entriesIn(columns)].length;
  if (entryCount === 0) return;
  db.prepare(
    'INSERT INTO template_contents (template_id, entry_count, columns_json) VALUES (?, ?, ?)',
  ).run(templateId, entryCount, JSON.stringify(columns));
}

/** Reads the entries in the user's own templates, by the ID of the template. */
export function readTemplateContents(
  db: DatabaseSync,
  userId: number,
): Map<string, ContentColumn[]> {
  const rows = db
    .prepare(
      `SELECT c.template_id, c.columns_json FROM template_contents c
       JOIN templates t ON t.id = c.template_id WHERE t.user_id = ?`,
    )
    .all(userId) as Array<{ template_id: string; columns_json: string }>;
  return new Map(rows.map((r) => [r.template_id, JSON.parse(r.columns_json) as ContentColumn[]]));
}

/** Reads a template of the user for changing it. */
export function getTemplateDetail(
  db: DatabaseSync,
  actor: Actor,
  templateId: string,
): BoardTemplateDetail {
  const columns = getTemplateColumns(db, actor, templateId);
  return { ...getTemplate(db, actor, templateId), columns: columns.map(describeColumn) };
}

const describeColumn = (column: ContentColumn): TemplateColumn => ({
  title: column.title,
  marksDone: column.marksDone ?? false,
  entryCount: [...entriesIn([column])].length,
});

/** Changes a template or who can use it. Boards made from it stay as they are. */
export function updateTemplate(
  db: DatabaseSync,
  actor: Actor,
  templateId: string,
  input: z.output<typeof updateTemplateSchema>,
): BoardTemplate {
  return withTransaction(db, () => {
    const template = getTemplate(db, actor, templateId);
    if (template.owner) {
      throw new DomainError(403, m.only_the_owner_can_change_this_template());
    }
    const { name, description, isShared } = { ...template, ...input };
    const hasNewColumns = input.columns && updateColumns(db, actor, templateId, input.columns);
    if (
      !hasNewColumns &&
      name === template.name &&
      description === template.description &&
      isShared === template.isShared
    ) {
      return template;
    }
    db.prepare(
      `UPDATE templates SET name = ?, description = ?, is_shared = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(name, description, isShared ? 1 : 0, templateId);
    if (isShared || template.isShared) notifyEveryone(db);
    return getTemplate(db, actor, templateId);
  });
}

/** Entries stay in their column, and go with it. Returns whether there is anything to change. */
function updateColumns(
  db: DatabaseSync,
  actor: Actor,
  templateId: string,
  { before, after }: NonNullable<z.output<typeof updateTemplateSchema>['columns']>,
): boolean {
  const current = getTemplateColumns(db, actor, templateId);
  const isCurrent =
    before.length === current.length &&
    current.map(describeColumn).every((column, i) => {
      const { title, marksDone, entryCount } = before[i];
      return (
        title === column.title && marksDone === column.marksDone && entryCount === column.entryCount
      );
    });
  const used = after.flatMap(({ from }) => from ?? []);
  if (
    !isCurrent ||
    new Set(used).size !== used.length ||
    used.some((from) => from >= current.length)
  ) {
    throw new DomainError(409, m.this_template_was_changed_somewhere_else());
  }
  if (
    after.length === current.length &&
    after.every(
      ({ title, marksDone, from }, i) =>
        from === i && title === before[i].title && marksDone === before[i].marksDone,
    )
  ) {
    return false;
  }

  const columns = after.map(({ title, marksDone, from }) => ({
    title,
    marksDone,
    entries: from === null ? [] : current[from].entries,
  }));
  db.prepare('UPDATE templates SET columns_json = ? WHERE id = ?').run(
    stringifyTemplateColumns(columns),
    templateId,
  );
  db.prepare('DELETE FROM template_contents WHERE template_id = ?').run(templateId);
  storeTemplateContent(db, templateId, columns);
  return true;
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
    throw new DomainError(403, m.only_the_owner_or_an_admin_can_delete_this_template());
  }
  db.prepare('DELETE FROM templates WHERE id = ?').run(templateId);
  if (template.isShared) notifyEveryone(db);
}
