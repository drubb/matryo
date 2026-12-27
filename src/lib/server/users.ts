import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import type { UserAccount, UserRole } from '#lib/types.js';
import { createSession, revokeAllApiTokens } from './auth.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { closeStreams, notifyEveryone, notifyOwnBoards } from './events.js';
import { consumeLink, findLink } from './links.js';
import { countSharedBoards } from './members.js';
import { hashPassword } from './password.js';
import { countSharedTemplates } from './templates.js';
import { insertUser } from './workspace.js';

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  disabled_at: string | null;
  root_board_id: string;
  created_at: string;
}

function mapUser(db: DatabaseSync, row: UserRow): UserAccount {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    disabled: row.disabled_at !== null,
    sharedBoards: countSharedBoards(db, { id: row.id, rootBoardId: row.root_board_id }),
    sharedTemplates: countSharedTemplates(db, row.id),
    createdAt: row.created_at,
  };
}

function getUserRow(db: DatabaseSync, id: number): UserRow {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!row) throw new DomainError(404, m.account_not_found());
  return row;
}

export function listUsers(db: DatabaseSync): UserAccount[] {
  const rows = db
    .prepare('SELECT * FROM users ORDER BY username_key ASC')
    .all() as unknown as UserRow[];
  return rows.map((row) => mapUser(db, row));
}

/** Without an active admin, nobody could invite people or create reset links. */
function assertOtherAdmin(db: DatabaseSync, user: UserRow): void {
  if (user.role !== 'admin' || user.disabled_at) return;
  const other = db
    .prepare(
      `SELECT 1 AS hit FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id != ? LIMIT 1`,
    )
    .get(user.id);
  if (!other) throw new DomainError(400, m.at_least_one_active_admin_is_required());
}

export function updateUser(
  db: DatabaseSync,
  id: number,
  input: { role?: UserRole; disabled?: boolean },
): UserAccount {
  return withTransaction(db, () => {
    const user = getUserRow(db, id);
    if (input.disabled || (input.role && input.role !== 'admin')) assertOtherAdmin(db, user);
    if (input.role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(input.role, id);
    if (input.disabled !== undefined) {
      db.prepare(
        `UPDATE users SET disabled_at = CASE WHEN ? THEN COALESCE(disabled_at, datetime('now')) END
         WHERE id = ?`,
      ).run(input.disabled ? 1 : 0, id);
      if (input.disabled) {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        closeStreams(id);
      }
    }
    return mapUser(db, getUserRow(db, id));
  });
}

/** Deletes an account with its boards, labels, templates and trash. */
export function deleteUser(db: DatabaseSync, id: number): void {
  withTransaction(db, () => {
    const user = getUserRow(db, id);
    assertOtherAdmin(db, user);
    notifyOwnBoards(db, { id, rootBoardId: user.root_board_id });
    if (countSharedTemplates(db, id) > 0) notifyEveryone(db);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    closeStreams(id);
    db.prepare('DELETE FROM entries WHERE id = ?').run(user.root_board_id);
  });
}

/** Creates an account from an invite and signs it in. Returns the session token. */
export async function acceptInvite(
  db: DatabaseSync,
  input: { token: string; username: string; displayName: string; password: string },
): Promise<string> {
  if (!findLink(db, 'invite', input.token)) throw expiredLink();
  const passwordHash = await hashPassword(input.password);
  const userId = withTransaction(db, () => {
    const link = findLink(db, 'invite', input.token);
    if (!link) throw expiredLink();
    consumeLink(db, link.id);
    return insertUser(db, { ...input, passwordHash, role: link.role });
  });
  return createSession(db, userId);
}

/** Sets a new password from a reset link. Signs out all sessions and revokes all API tokens. */
export async function resetPassword(
  db: DatabaseSync,
  input: { token: string; password: string },
): Promise<void> {
  if (!findLink(db, 'reset', input.token)) throw expiredLink();
  const passwordHash = await hashPassword(input.password);
  withTransaction(db, () => {
    const link = findLink(db, 'reset', input.token);
    if (!link) throw expiredLink();
    consumeLink(db, link.id);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, link.userId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(link.userId);
    revokeAllApiTokens(db, link.userId!);
  });
}

function expiredLink(): DomainError {
  return new DomainError(404, m.this_link_has_expired_or_was_already());
}
