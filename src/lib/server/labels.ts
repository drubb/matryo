import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Label, LabelColor } from '#lib/types.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';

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

function getLabel(db: DatabaseSync, id: string): Label {
  const row = db.prepare(`${LABEL_SELECT} WHERE l.id = ?`).get(id) as RawLabelRow | undefined;
  if (!row) throw new DomainError(404, 'Label not found');
  return mapLabel(row);
}

function assertNameIsFree(db: DatabaseSync, name: string, exceptId = ''): void {
  const taken = db
    .prepare('SELECT 1 AS hit FROM labels WHERE name = ? AND id != ?')
    .get(name, exceptId);
  if (taken) throw new DomainError(409, `A label named "${name}" already exists`);
}

export function listLabels(db: DatabaseSync): Label[] {
  const rows = db
    .prepare(`${LABEL_SELECT} ORDER BY l.name COLLATE NOCASE ASC`)
    .all() as unknown as RawLabelRow[];
  return rows.map(mapLabel);
}

export function createLabel(db: DatabaseSync, input: { name: string; color: LabelColor }): Label {
  return withTransaction(db, () => {
    const name = input.name.trim();
    assertNameIsFree(db, name);
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO labels (id, name, color) VALUES (?, ?, ?)').run(id, name, input.color);
    return getLabel(db, id);
  });
}

export function updateLabel(
  db: DatabaseSync,
  id: string,
  input: { name?: string; color?: LabelColor },
): Label {
  return withTransaction(db, () => {
    const current = getLabel(db, id);
    const name = input.name?.trim() ?? current.name;
    assertNameIsFree(db, name, id);
    db.prepare('UPDATE labels SET name = ?, color = ? WHERE id = ?').run(
      name,
      input.color ?? current.color,
      id,
    );
    return getLabel(db, id);
  });
}

export function deleteLabel(db: DatabaseSync, id: string): void {
  const res = db.prepare('DELETE FROM labels WHERE id = ?').run(id);
  if (Number(res.changes) === 0) throw new DomainError(404, 'Label not found');
}

/** Replaces the labels of an entry. Must run inside a transaction. Returns true if they changed. */
export function setEntryLabels(db: DatabaseSync, entryId: string, labelIds: string[]): boolean {
  const next = [...new Set(labelIds)].sort();
  const current = (
    db
      .prepare('SELECT label_id FROM entry_labels WHERE entry_id = ? ORDER BY label_id')
      .all(entryId) as Array<{ label_id: string }>
  ).map((r) => r.label_id);
  if (current.join('\0') === next.join('\0')) return false;

  const exists = db.prepare('SELECT 1 AS hit FROM labels WHERE id = ?');
  if (next.some((id) => !exists.get(id))) throw new DomainError(404, 'Label not found');

  db.prepare('DELETE FROM entry_labels WHERE entry_id = ?').run(entryId);
  const insert = db.prepare('INSERT INTO entry_labels (entry_id, label_id) VALUES (?, ?)');
  for (const labelId of next) insert.run(entryId, labelId);
  return true;
}
