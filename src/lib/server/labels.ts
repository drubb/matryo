import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Label, LabelColor } from '#lib/types.js';
import { VISIBLE_BOARDS, VISIBLE_ENTRY, visibleBoardsParams, type Actor } from './access.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyOwnBoards } from './events.js';

interface RawLabelRow {
  id: string;
  name: string;
  color: LabelColor;
  usage_count: number;
}

const LABEL_SELECT = `SELECT l.id, l.name, l.color,
  (SELECT COUNT(*) FROM entry_labels el WHERE el.label_id = l.id) AS usage_count
  FROM labels l`;

function mapLabel(row: RawLabelRow): Label {
  return { id: row.id, name: row.name, color: row.color, usageCount: Number(row.usage_count) };
}

function getLabel(db: DatabaseSync, actor: Actor, id: string): Label {
  const row = db.prepare(`${LABEL_SELECT} WHERE l.id = ? AND l.user_id = ?`).get(id, actor.id) as
    RawLabelRow | undefined;
  if (!row) throw new DomainError(404, m.label_not_found());
  return mapLabel(row);
}

function assertNameIsFree(db: DatabaseSync, actor: Actor, name: string, exceptId = ''): void {
  const taken = db
    .prepare('SELECT 1 AS hit FROM labels WHERE user_id = ? AND name = ? AND id != ?')
    .get(actor.id, name, exceptId);
  if (taken) throw new DomainError(409, m.a_label_named_name_already_exists({ name }));
}

export function listLabels(db: DatabaseSync, actor: Actor): Label[] {
  const rows = db
    .prepare(`${LABEL_SELECT} WHERE l.user_id = ? ORDER BY l.name COLLATE NOCASE ASC`)
    .all(actor.id) as unknown as RawLabelRow[];
  return rows.map(mapLabel);
}

/**
 * Lists the labels on everything the user can see, for the filter of the search. Labels with the
 * same name count as one, and the user's own ones decide about the color.
 */
export function listUsedLabels(
  db: DatabaseSync,
  actor: Actor,
): Array<Pick<Label, 'name' | 'color'>> {
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT l.name, l.color, MIN(l.user_id != ?) AS is_foreign
       FROM labels l
       JOIN entry_labels el ON el.label_id = l.id
       JOIN entries e ON e.id = el.entry_id
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE ${VISIBLE_ENTRY}
       GROUP BY l.name COLLATE NOCASE
       ORDER BY l.name COLLATE NOCASE`,
    )
    .all(...visibleBoardsParams(actor), actor.id) as unknown as Array<
    Pick<Label, 'name' | 'color'>
  >;
  return rows.map(({ name, color }) => ({ name, color }));
}

/**
 * Lists another user's labels as far as they are used on boards the reader can see. The names of
 * all their other labels stay private.
 */
export function listSharedLabels(db: DatabaseSync, actor: Actor, ownerId: number): Label[] {
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT l.id, l.name, l.color, COUNT(*) AS usage_count
       FROM labels l
       JOIN entry_labels el ON el.label_id = l.id
       JOIN entries e ON e.id = el.entry_id
       LEFT JOIN columns c ON c.id = e.column_id
       WHERE l.user_id = ? AND ${VISIBLE_ENTRY}
       GROUP BY l.id
       ORDER BY l.name COLLATE NOCASE ASC`,
    )
    .all(...visibleBoardsParams(actor), ownerId) as unknown as RawLabelRow[];
  return rows.map(mapLabel);
}

export function createLabel(
  db: DatabaseSync,
  actor: Actor,
  input: { name: string; color: LabelColor },
): Label {
  return withTransaction(db, () => {
    const name = input.name.trim();
    assertNameIsFree(db, actor, name);
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO labels (id, user_id, name, color) VALUES (?, ?, ?, ?)').run(
      id,
      actor.id,
      name,
      input.color,
    );
    notifyOwnBoards(db, actor);
    return getLabel(db, actor, id);
  });
}

export function updateLabel(
  db: DatabaseSync,
  actor: Actor,
  id: string,
  input: { name?: string; color?: LabelColor },
): Label {
  return withTransaction(db, () => {
    const current = getLabel(db, actor, id);
    const name = input.name?.trim() ?? current.name;
    assertNameIsFree(db, actor, name, id);
    db.prepare('UPDATE labels SET name = ?, color = ? WHERE id = ?').run(
      name,
      input.color ?? current.color,
      id,
    );
    notifyOwnBoards(db, actor);
    return getLabel(db, actor, id);
  });
}

export function deleteLabel(db: DatabaseSync, actor: Actor, id: string): void {
  const res = db.prepare('DELETE FROM labels WHERE id = ? AND user_id = ?').run(id, actor.id);
  if (Number(res.changes) === 0) throw new DomainError(404, m.label_not_found());
  notifyOwnBoards(db, actor);
}

/**
 * Replaces the labels of an entry with labels of its owner. Must run inside a transaction.
 * Returns true if they changed.
 */
export function setEntryLabels(
  db: DatabaseSync,
  ownerId: number | null,
  entryId: string,
  labelIds: string[],
): boolean {
  const next = [...new Set(labelIds)].sort();
  const current = (
    db
      .prepare('SELECT label_id FROM entry_labels WHERE entry_id = ? ORDER BY label_id')
      .all(entryId) as Array<{ label_id: string }>
  ).map((r) => r.label_id);
  if (current.join('\0') === next.join('\0')) return false;

  const exists = db.prepare('SELECT 1 AS hit FROM labels WHERE id = ? AND user_id = ?');
  if (next.some((id) => !exists.get(id, ownerId))) throw new DomainError(404, m.label_not_found());

  db.prepare('DELETE FROM entry_labels WHERE entry_id = ?').run(entryId);
  const insert = db.prepare('INSERT INTO entry_labels (entry_id, label_id) VALUES (?, ?)');
  for (const labelId of next) insert.run(entryId, labelId);
  return true;
}
