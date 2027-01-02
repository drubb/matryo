import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Cookies } from '@sveltejs/kit';
import type { ApiToken, ApiTokenScope, UserRole } from '#lib/types.js';
import type { Actor } from './access.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import {
  hashPassword,
  needsPasswordRehash,
  verifyDummyPassword,
  verifyPassword,
} from './password.js';
import { insertUser, usernameKey } from './workspace.js';

export const SESSION_COOKIE_NAME = 'matryo_session';
const SESSION_TTL_DAYS = 30;
const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * 24 * 60 * 60;

export interface SessionUser extends Actor {
  username: string;
  displayName: string;
  role: UserRole;
  /** The admin who can reset the instance, and who always stays an admin. */
  isFirstAdmin: boolean;
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  root_board_id: string;
  is_first_admin: number;
}

const USER_COLUMNS = 'u.id, u.username, u.display_name, u.role, u.root_board_id, u.is_first_admin';

function mapSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    rootBoardId: row.root_board_id,
    isFirstAdmin: Boolean(row.is_first_admin),
  };
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hasAnyUser(db: DatabaseSync): boolean {
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  return row.count > 0;
}

export class SetupAlreadyCompletedError extends Error {
  constructor() {
    super(m.account_has_already_been_created());
    this.name = 'SetupAlreadyCompletedError';
  }
}

const META_SETUP_CODE_HASH = 'setup_code_hash';
const SETUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SETUP_CODE_GLOBAL_KEY = '__matryoSetupCodeLogged';

function normalizeSetupCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

function generateReadableSetupCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += SETUP_CODE_ALPHABET[bytes[i] % SETUP_CODE_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function storeSetupCodeHash(db: DatabaseSync, code: string): void {
  const normalized = normalizeSetupCode(code);
  const hash = hashToken(`setup:${normalized}`);
  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(META_SETUP_CODE_HASH, hash);
}

/**
 * Ensures a hashed one-time setup code exists while the instance has no user account.
 * Prints the generated code to the server log once per process (unless MATRYO_SETUP_CODE is set).
 */
/** Databases that already have an account, so later requests skip the setup check. */
const setupFinished = new WeakSet<DatabaseSync>();

export function ensureSetupCode(db: DatabaseSync): void {
  if (setupFinished.has(db)) return;
  if (hasAnyUser(db)) {
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_SETUP_CODE_HASH);
    setupFinished.add(db);
    return;
  }

  const g = globalThis as typeof globalThis & { __matryoSetupCodeLogged?: string };
  const envCode = process.env.MATRYO_SETUP_CODE?.trim();
  if (envCode) {
    storeSetupCodeHash(db, envCode);
    if (g[SETUP_CODE_GLOBAL_KEY] !== '__env__') {
      g[SETUP_CODE_GLOBAL_KEY] = '__env__';
      console.log('[matryo] First-run setup is protected by MATRYO_SETUP_CODE.');
    }
    return;
  }

  const existing = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get(META_SETUP_CODE_HASH) as { value: string } | undefined;

  if (existing?.value && g[SETUP_CODE_GLOBAL_KEY] && g[SETUP_CODE_GLOBAL_KEY] !== '__env__') {
    return;
  }

  const code = generateReadableSetupCode();
  storeSetupCodeHash(db, code);
  g[SETUP_CODE_GLOBAL_KEY] = code;
  console.log(
    `\n[matryo] ============================================\n` +
      `[matryo] First-run setup code: ${code}\n` +
      `[matryo] Enter this code on /login to create your account,\n` +
      `[matryo] or set MATRYO_USERNAME and MATRYO_PASSWORD.\n` +
      `[matryo] ============================================\n`,
  );
}

export function verifySetupCode(db: DatabaseSync, rawCode: string | undefined): boolean {
  if (!rawCode) return false;
  const normalized = normalizeSetupCode(rawCode);
  if (!normalized) return false;

  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(META_SETUP_CODE_HASH) as
    { value: string } | undefined;
  if (!row?.value || row.value.length !== 64) return false;

  const incoming = Buffer.from(hashToken(`setup:${normalized}`), 'hex');
  const stored = Buffer.from(row.value, 'hex');
  if (incoming.length !== stored.length) return false;
  return crypto.timingSafeEqual(incoming, stored);
}

/** Creates the first account during setup. It becomes admin. */
export async function createFirstUser(
  db: DatabaseSync,
  username: string,
  password: string,
): Promise<SessionUser> {
  if (hasAnyUser(db)) throw new SetupAlreadyCompletedError();
  const passwordHash = await hashPassword(password);
  const id = withTransaction(db, () => {
    if (hasAnyUser(db)) throw new SetupAlreadyCompletedError();
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_SETUP_CODE_HASH);
    return insertUser(db, { username, passwordHash, role: 'admin' });
  });
  return getActiveUser(db, id)!;
}

function getActiveUser(db: DatabaseSync, id: number): SessionUser | null {
  const row = db
    .prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ? AND u.disabled_at IS NULL`)
    .get(id) as UserRow | undefined;
  return row ? mapSessionUser(row) : null;
}

export async function authenticateUser(
  db: DatabaseSync,
  username: string,
  password: string,
): Promise<SessionUser | null> {
  const row = db
    .prepare('SELECT id, password_hash FROM users WHERE username_key = ? AND disabled_at IS NULL')
    .get(usernameKey(username)) as { id: number; password_hash: string } | undefined;
  if (!row) {
    await verifyDummyPassword(password);
    return null;
  }
  if (!(await verifyPassword(password, row.password_hash))) return null;

  if (needsPasswordRehash(row.password_hash)) {
    replacePasswordHash(db, row.id, row.password_hash, await hashPassword(password));
  }
  // The account may have been disabled or deleted while the password was checked.
  return getActiveUser(db, row.id);
}

/** Asks for the password once more, since a session alone must not be enough for some actions. */
export async function confirmPassword(
  db: DatabaseSync,
  userId: number,
  password: string,
): Promise<void> {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    { password_hash: string } | undefined;
  if (!row) throw new DomainError(404, m.account_not_found());
  if (!(await verifyPassword(password, row.password_hash))) {
    throw new DomainError(403, m.current_password_is_incorrect());
  }
}

/** Replaces a password hash unless it was changed in the meantime. */
function replacePasswordHash(db: DatabaseSync, id: number, from: string, to: string): boolean {
  const res = db
    .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
    .run(to, id, from);
  return Number(res.changes) > 0;
}

export async function updateUserAccount(
  db: DatabaseSync,
  userId: number,
  currentPassword: string,
  patch: {
    username?: string;
    displayName?: string;
    newPassword?: string;
    revokeApiTokens?: boolean;
  },
  keepSessionTokenHash: string | null = null,
): Promise<SessionUser> {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    { password_hash: string } | undefined;
  if (!row) {
    throw new DomainError(404, m.account_not_found());
  }
  if (!(await verifyPassword(currentPassword, row.password_hash))) {
    throw new DomainError(403, m.current_password_is_incorrect());
  }
  const nextPassword =
    patch.newPassword ?? (needsPasswordRehash(row.password_hash) ? currentPassword : undefined);
  const nextHash = nextPassword === undefined ? undefined : await hashPassword(nextPassword);

  return withTransaction(db, () => {
    if (nextHash && !replacePasswordHash(db, userId, row.password_hash, nextHash)) {
      throw new DomainError(409, m.the_password_was_changed_in_the_meantime());
    }

    if (patch.username !== undefined) {
      const username = patch.username.trim();
      const key = usernameKey(username);
      const taken = db
        .prepare('SELECT 1 AS hit FROM users WHERE username_key = ? AND id != ?')
        .get(key, userId);
      if (taken) throw new DomainError(409, m.this_username_is_already_taken());
      db.prepare('UPDATE users SET username = ?, username_key = ? WHERE id = ?').run(
        username,
        key,
        userId,
      );
    }
    if (patch.displayName !== undefined) {
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(
        patch.displayName.trim(),
        userId,
      );
    }

    if (patch.newPassword !== undefined) {
      // Invalidate all other active sessions and open reset links on password change
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?').run(
        userId,
        keepSessionTokenHash,
      );
      db.prepare('DELETE FROM account_links WHERE user_id = ?').run(userId);
      // Revoke all API tokens on password change unless explicitly opted out
      if (patch.revokeApiTokens !== false) revokeAllApiTokens(db, userId);
    }

    const user = getActiveUser(db, userId);
    if (!user) throw new DomainError(404, m.account_not_found());
    return user;
  });
}

export function createSession(db: DatabaseSync, userId: number): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  db.prepare(`DELETE FROM sessions WHERE datetime(expires_at) <= datetime('now')`).run();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt,
  );
  return rawToken;
}

export function getSessionUser(
  db: DatabaseSync,
  rawToken: string | undefined,
): { user: SessionUser; tokenHash: string } | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT ${USER_COLUMNS}
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')
         AND u.disabled_at IS NULL`,
    )
    .get(tokenHash) as UserRow | undefined;

  if (!row) return null;
  return { user: mapSessionUser(row), tokenHash };
}

/** For connections that stay open longer than a single request. */
export function isSessionActive(db: DatabaseSync, tokenHash: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')
         AND u.disabled_at IS NULL`,
    )
    .get(tokenHash);
  return row !== undefined;
}

export function deleteSessionByHash(db: DatabaseSync, tokenHash: string | null): void {
  if (!tokenHash) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

// --- API bearer tokens (stored hashed) ---
const API_TOKEN_PREFIX = 'mtr_';

interface ApiTokenRow {
  id: string;
  name: string;
  scope: ApiTokenScope;
  created_at: string;
  expires_at: string | null;
  is_expired: number;
  last_used_at: string | null;
}

const TOKEN_IS_EXPIRED = `(t.expires_at IS NOT NULL AND t.expires_at <= datetime('now'))`;

const API_TOKEN_SELECT = `SELECT t.id, t.name, t.scope, t.created_at, t.expires_at, t.last_used_at,
  ${TOKEN_IS_EXPIRED} AS is_expired
  FROM api_tokens t`;

function mapApiToken(row: ApiTokenRow): ApiToken {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    isExpired: Boolean(row.is_expired),
    lastUsedAt: row.last_used_at,
  };
}

/** Lists a user's tokens, newest first. Expired ones stay listed, so nobody wonders about them. */
export function listApiTokens(db: DatabaseSync, userId: number): ApiToken[] {
  const rows = db
    .prepare(`${API_TOKEN_SELECT} WHERE t.user_id = ? ORDER BY t.created_at DESC, t.rowid DESC`)
    .all(userId) as unknown as ApiTokenRow[];
  return rows.map(mapApiToken);
}

/** Creates a token. This is the only time it can be read, since just a hash is stored. */
export function createApiToken(
  db: DatabaseSync,
  userId: number,
  input: { name: string; scope: ApiTokenScope; expiresAt?: string | null },
): ApiToken & { token: string } {
  const token = `${API_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO api_tokens (id, user_id, name, token_hash, scope, expires_at)
     VALUES (?, ?, ?, ?, ?, datetime(?))`,
  ).run(id, userId, input.name, hashToken(token), input.scope, input.expiresAt ?? null);
  const row = db.prepare(`${API_TOKEN_SELECT} WHERE t.id = ?`).get(id) as unknown as ApiTokenRow;
  return { ...mapApiToken(row), token };
}

export function revokeApiToken(db: DatabaseSync, userId: number, id: string): void {
  const res = db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, userId);
  if (Number(res.changes) === 0) throw new DomainError(404, m.token_not_found());
}

export function revokeAllApiTokens(db: DatabaseSync, userId: number): void {
  db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(userId);
}

export function getUserByApiToken(
  db: DatabaseSync,
  rawToken: string | undefined,
): { user: SessionUser; scope: ApiTokenScope } | null {
  if (!rawToken || !rawToken.startsWith(API_TOKEN_PREFIX)) return null;
  // Only a hash is looked up, so the time this takes says nothing about valid tokens.
  const row = db
    .prepare(
      `SELECT ${USER_COLUMNS}, t.id AS token_id, t.name AS token_name, t.scope,
         (t.last_used_at IS NULL OR t.last_used_at <= datetime('now', '-1 hour')) AS is_use_due
       FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND NOT ${TOKEN_IS_EXPIRED} AND u.disabled_at IS NULL`,
    )
    .get(hashToken(rawToken)) as
    | (UserRow & {
        token_id: string;
        token_name: string;
        scope: ApiTokenScope;
        is_use_due: number;
      })
    | undefined;
  if (!row) return null;
  // Not on every request, since each update is a write to the database.
  if (row.is_use_due) {
    db.prepare(`UPDATE api_tokens SET last_used_at = datetime('now') WHERE id = ?`).run(
      row.token_id,
    );
  }
  return { user: { ...mapSessionUser(row), tokenName: row.token_name }, scope: row.scope };
}

export function shouldUseSecureCookie(): boolean {
  return process.env.COOKIE_SECURE === 'true';
}

export function setSessionCookie(cookies: Cookies, rawToken: string): void {
  cookies.set(SESSION_COOKIE_NAME, rawToken, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(cookies: Cookies): void {
  cookies.delete(SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(),
  });
}

// Simple in-memory login rate limiter (by default 10 failed attempts per key per 15 min)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 10;
const RATE_MAX_KEYS = 10_000;
const failedAttempts = new Map<string, number[]>();

function pruneFailedAttempts(now: number): void {
  for (const [k, timestamps] of failedAttempts) {
    const recent = timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length === 0) {
      failedAttempts.delete(k);
    } else if (recent.length !== timestamps.length) {
      failedAttempts.set(k, recent);
    }
  }
  while (failedAttempts.size >= RATE_MAX_KEYS) {
    const oldestKey = failedAttempts.keys().next().value;
    if (oldestKey === undefined) break;
    failedAttempts.delete(oldestKey);
  }
}

export function isLoginRateLimited(
  key: string,
  now = Date.now(),
  maxAttempts = RATE_MAX_ATTEMPTS,
): boolean {
  const recent = (failedAttempts.get(key) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length === 0) {
    failedAttempts.delete(key);
    return false;
  }
  failedAttempts.set(key, recent);
  return recent.length >= maxAttempts;
}

export function recordFailedLogin(key: string, now = Date.now()): void {
  if (failedAttempts.size >= RATE_MAX_KEYS && !failedAttempts.has(key)) {
    pruneFailedAttempts(now);
  }
  const recent = (failedAttempts.get(key) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  recent.push(now);
  failedAttempts.delete(key);
  failedAttempts.set(key, recent);
}

export function clearFailedLogins(key: string): void {
  failedAttempts.delete(key);
}

/** Limits guesses of the password of somebody who is signed in. `run` answers wrong ones with 403. */
export async function limitPasswordAttempts<T>(userId: number, run: () => Promise<T>): Promise<T> {
  const key = `account:${userId}`;
  if (isLoginRateLimited(key)) {
    throw new DomainError(429, m.too_many_failed_password_attempts_please_wait());
  }
  // Counts before the password is checked, since checks of parallel requests overlap.
  recordFailedLogin(key);
  try {
    const result = await run();
    clearFailedLogins(key);
    return result;
  } catch (err) {
    // Any other error means that the password was right.
    if (!(err instanceof DomainError && err.status === 403)) clearFailedLogins(key);
    throw err;
  }
}

/** Allows several people behind one address, but not trying passwords for many accounts. */
const RATE_MAX_ATTEMPTS_PER_IP = 50;

/**
 * Counts a login attempt, or returns null if there were too many. Attempts count before the password
 * is checked, since checks run in parallel. A successful login only clears attempts for that
 * account. Otherwise, logging in to one account would allow unlimited guesses for others.
 */
export function startLoginAttempt(ip: string, username: string): { succeed: () => void } | null {
  const ipKey = `login:${ip}`;
  const userKey = `login:${ip}:${usernameKey(username)}`;
  const now = Date.now();
  if (isLoginRateLimited(ipKey, now, RATE_MAX_ATTEMPTS_PER_IP)) return null;
  if (isLoginRateLimited(userKey, now)) return null;
  recordFailedLogin(ipKey, now);
  recordFailedLogin(userKey, now);
  return {
    succeed: () => {
      clearFailedLogins(userKey);
      const attempts = failedAttempts.get(ipKey);
      const index = attempts?.indexOf(now) ?? -1;
      if (attempts && index !== -1) attempts.splice(index, 1);
    },
  };
}
