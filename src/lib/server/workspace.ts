import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '#lib/types.js';
import { DomainError } from './errors.js';

/** A column of a new board. */
export interface NewColumn {
  title: string;
  marksDone?: boolean;
}

export const defaultColumns = (): NewColumn[] => [
  { title: m.column_to_do() },
  { title: m.column_in_progress() },
  { title: m.column_done(), marksDone: true },
];

/** Templates store the titles of their columns, and an object for those that mark entries as done. */
export const stringifyTemplateColumns = (columns: NewColumn[]): string =>
  JSON.stringify(columns.map(({ title, marksDone }) => (marksDone ? { title, marksDone } : title)));

export function parseTemplateColumns(json: string): NewColumn[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((column: unknown): NewColumn[] => {
    if (typeof column === 'string') return [{ title: column }];
    const { title, marksDone } = (column ?? {}) as Partial<Record<keyof NewColumn, unknown>>;
    return typeof title === 'string' ? [{ title, marksDone: marksDone === true }] : [];
  });
}

/** Usernames are compared in this form, so `Jörg` and `JÖRG` are the same account. */
export function usernameKey(username: string): string {
  return username.trim().normalize('NFKC').toLowerCase();
}

/** Creates an empty Home, which belongs to nobody until its ID is stored with an account. */
export function createHome(db: DatabaseSync): string {
  const rootId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO entries (id, column_id, type, title, description, position)
     VALUES (?, NULL, 'board', 'Home', ?, 0)`,
  ).run(rootId, m.your_top_level_matryo_workspace());
  const insertCol = db.prepare(
    `INSERT INTO columns (id, board_id, title, position, marks_done) VALUES (?, ?, ?, ?, ?)`,
  );
  defaultColumns().forEach(({ title, marksDone }, idx) =>
    insertCol.run(crypto.randomUUID(), rootId, title, idx, Number(marksDone ?? false)),
  );
  return rootId;
}

export function addStarterTemplate(db: DatabaseSync, userId: number): void {
  db.prepare(
    `INSERT INTO templates (id, user_id, name, description, columns_json) VALUES (?, ?, ?, ?, ?)`,
  ).run(
    crypto.randomUUID(),
    userId,
    'Kanban',
    m.classic_three_column_workflow(),
    stringifyTemplateColumns(defaultColumns()),
  );
}

/**
 * Creates an account with its own Home and starter template. Must run inside a transaction.
 * The first account takes over boards without an owner, which exist if the account of an
 * older installation was removed from the database by hand. If it is an admin, it always stays one.
 */
export function insertUser(
  db: DatabaseSync,
  input: { username: string; displayName?: string; passwordHash: string; role: UserRole },
): number {
  const username = input.username.trim();
  const key = usernameKey(username);
  if (db.prepare('SELECT 1 AS hit FROM users WHERE username_key = ?').get(key)) {
    throw new DomainError(409, m.this_username_is_already_taken());
  }
  const isFirst = !db.prepare('SELECT 1 AS hit FROM users LIMIT 1').get();
  const unowned = isFirst
    ? (db.prepare('SELECT id FROM entries WHERE column_id IS NULL LIMIT 1').get() as
        { id: string } | undefined)
    : undefined;

  const res = db
    .prepare(
      `INSERT INTO users (username, username_key, display_name, password_hash, role, root_board_id,
         is_first_admin)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      username,
      key,
      input.displayName?.trim() ?? '',
      input.passwordHash,
      input.role,
      unowned?.id ?? createHome(db),
      isFirst && input.role === 'admin' ? 1 : 0,
    );
  const userId = Number(res.lastInsertRowid);

  if (unowned) {
    for (const table of ['labels', 'templates', 'trash']) {
      db.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id IS NULL`).run(userId);
    }
  } else {
    addStarterTemplate(db, userId);
  }
  return userId;
}
