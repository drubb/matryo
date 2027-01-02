import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AccountInvite, UserRole } from '#lib/types.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';

/** scripts/reset-password.mjs creates the same kind of reset link without the app. */
const INVITE_DAYS = 7;
const RESET_HOURS = 24;

interface LinkRow {
  id: string;
  kind: 'invite' | 'reset';
  user_id: number | null;
  role: UserRole;
  note: string;
  expires_at: string;
}

export interface CreatedLink {
  /** Shown once. Only a hash is stored. */
  token: string;
  path: string;
  expiresAt: string;
}

function hashLinkToken(token: string): string {
  return crypto.createHash('sha256').update(`link:${token}`).digest('hex');
}

function insertLink(
  db: DatabaseSync,
  link: { kind: 'invite' | 'reset'; userId: number | null; role: UserRole; note: string },
  lifetime: string,
): CreatedLink {
  db.prepare(`DELETE FROM account_links WHERE expires_at <= datetime('now')`).run();
  const token = crypto.randomBytes(32).toString('base64url');
  const row = db
    .prepare(
      `INSERT INTO account_links (id, token_hash, kind, user_id, role, note, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?)) RETURNING expires_at`,
    )
    .get(
      crypto.randomUUID(),
      hashLinkToken(token),
      link.kind,
      link.userId,
      link.role,
      link.note,
      lifetime,
    ) as { expires_at: string };
  return { token, path: `/${link.kind}/${token}`, expiresAt: row.expires_at };
}

export function createInvite(
  db: DatabaseSync,
  input: { role: UserRole; note: string },
): CreatedLink {
  return withTransaction(db, () =>
    insertLink(db, { kind: 'invite', userId: null, ...input }, `+${INVITE_DAYS} days`),
  );
}

/**
 * Creates a link to choose a new password. Earlier links for the account stop working. There is none
 * for the first admin, since other admins could use it to get into the account.
 */
export function createResetLink(db: DatabaseSync, userId: number): CreatedLink {
  return withTransaction(db, () => {
    const user = db.prepare('SELECT is_first_admin FROM users WHERE id = ?').get(userId) as
      { is_first_admin: number } | undefined;
    if (!user) throw new DomainError(404, m.account_not_found());
    if (user.is_first_admin) {
      throw new DomainError(403, m.a_reset_link_for_the_first_admin_needs_the_server());
    }
    db.prepare('DELETE FROM account_links WHERE user_id = ?').run(userId);
    return insertLink(
      db,
      { kind: 'reset', userId, role: 'user', note: '' },
      `+${RESET_HOURS} hours`,
    );
  });
}

export function listInvites(db: DatabaseSync): AccountInvite[] {
  const rows = db
    .prepare(
      `SELECT id, role, note, expires_at FROM account_links
       WHERE kind = 'invite' AND expires_at > datetime('now') ORDER BY created_at DESC, rowid DESC`,
    )
    .all() as unknown as LinkRow[];
  return rows.map((r) => ({ id: r.id, role: r.role, note: r.note, expiresAt: r.expires_at }));
}

export function deleteInvite(db: DatabaseSync, id: string): void {
  const res = db.prepare(`DELETE FROM account_links WHERE id = ? AND kind = 'invite'`).run(id);
  if (Number(res.changes) === 0) throw new DomainError(404, m.invite_not_found());
}

/** Finds a link that still works. */
export function findLink(
  db: DatabaseSync,
  kind: 'invite' | 'reset',
  token: string,
): { id: string; userId: number | null; role: UserRole } | null {
  const row = db
    .prepare(
      `SELECT id, user_id, role FROM account_links
       WHERE token_hash = ? AND kind = ? AND expires_at > datetime('now')`,
    )
    .get(hashLinkToken(token), kind) as LinkRow | undefined;
  return row ? { id: row.id, userId: row.user_id, role: row.role } : null;
}

/** Uses up a link. Must run in the same transaction as the change it allows. */
export function consumeLink(db: DatabaseSync, id: string): void {
  const res = db.prepare('DELETE FROM account_links WHERE id = ?').run(id);
  if (Number(res.changes) === 0) {
    throw new DomainError(404, m.this_link_has_expired_or_was_already());
  }
}
