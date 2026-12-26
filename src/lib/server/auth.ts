import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Cookies } from '@sveltejs/kit';
import { hashPassword, needsPasswordRehash, verifyPassword, withTransaction } from './db.js';
import { DomainError } from './boards.js';

const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export const SESSION_COOKIE_NAME = 'matryo_session';
const SESSION_TTL_DAYS = 30;
const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * 24 * 60 * 60;

export interface SessionUser {
  id: number;
  username: string;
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
    super('Account has already been created');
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

export function createSingleUser(
  db: DatabaseSync,
  username: string,
  password: string,
): SessionUser {
  return withTransaction(db, () => {
    const existing = db.prepare('SELECT id FROM users WHERE id = 1').get() as
      { id: number } | undefined;
    if (existing) {
      throw new SetupAlreadyCompletedError();
    }
    const cleanUsername = username.trim();
    const passwordHash = hashPassword(password);
    db.prepare('INSERT INTO users (id, username, password_hash) VALUES (1, ?, ?)').run(
      cleanUsername,
      passwordHash,
    );
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_SETUP_CODE_HASH);
    return { id: 1, username: cleanUsername };
  });
}

export function authenticateUser(
  db: DatabaseSync,
  username: string,
  password: string,
): SessionUser | null {
  const row = db
    .prepare('SELECT id, username, password_hash FROM users WHERE username = ? COLLATE NOCASE')
    .get(username.trim()) as { id: number; username: string; password_hash: string } | undefined;

  if (!row) {
    // Perform a dummy argon2id comparison to equalize timing
    verifyPassword(password, DUMMY_ARGON2_HASH);
    return null;
  }

  if (!verifyPassword(password, row.password_hash)) {
    return null;
  }

  if (needsPasswordRehash(row.password_hash)) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(password),
      row.id,
    );
  }

  return { id: row.id, username: row.username };
}

export function updateUserAccount(
  db: DatabaseSync,
  userId: number,
  currentPassword: string,
  patch: { username?: string; newPassword?: string; revokeApiToken?: boolean },
  keepSessionTokenHash: string | null = null,
): SessionUser {
  return withTransaction(db, () => {
    const row = db
      .prepare('SELECT id, username, password_hash FROM users WHERE id = ?')
      .get(userId) as { id: number; username: string; password_hash: string } | undefined;

    if (!row) {
      throw new DomainError(404, 'Account not found');
    }

    if (!verifyPassword(currentPassword, row.password_hash)) {
      throw new DomainError(403, 'Current password is incorrect');
    }

    let nextUsername = row.username;
    if (patch.username !== undefined) {
      nextUsername = patch.username.trim();
      if (nextUsername !== row.username) {
        db.prepare('UPDATE users SET username = ? WHERE id = ?').run(nextUsername, userId);
      }
    }

    if (patch.newPassword !== undefined) {
      const nextHash = hashPassword(patch.newPassword);
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userId);

      // Invalidate all other active sessions on password change
      if (keepSessionTokenHash) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
          userId,
          keepSessionTokenHash,
        );
      } else {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      }

      // Revoke the API bearer token on password change unless explicitly opted out
      if (patch.revokeApiToken !== false) {
        db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_API_TOKEN_HASH);
        db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_API_TOKEN_CREATED_AT);
      }
    } else if (needsPasswordRehash(row.password_hash)) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
        hashPassword(currentPassword),
        userId,
      );
    }

    return { id: userId, username: nextUsername };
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
      `SELECT u.id, u.username
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND datetime(s.expires_at) > datetime('now')`,
    )
    .get(tokenHash) as { id: number; username: string } | undefined;

  if (!row) return null;
  return { user: { id: row.id, username: row.username }, tokenHash };
}

export function deleteSessionByHash(db: DatabaseSync, tokenHash: string | null): void {
  if (!tokenHash) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

// --- API Bearer Token (single-user, stored hashed in app_meta) ---
const META_API_TOKEN_HASH = 'api_token_hash';
const META_API_TOKEN_CREATED_AT = 'api_token_created_at';
const API_TOKEN_PREFIX = 'mtr_';

export interface ApiTokenStatus {
  hasToken: boolean;
  createdAt: string | null;
}

export function getApiTokenStatus(db: DatabaseSync): ApiTokenStatus {
  const hashRow = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get(META_API_TOKEN_HASH) as { value: string } | undefined;
  if (!hashRow?.value) {
    return { hasToken: false, createdAt: null };
  }
  const createdRow = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get(META_API_TOKEN_CREATED_AT) as { value: string } | undefined;
  return {
    hasToken: true,
    createdAt: createdRow?.value ?? null,
  };
}

export function generateApiToken(db: DatabaseSync): { token: string; createdAt: string } {
  const token = `${API_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashToken(token);
  const createdAt = new Date().toISOString();

  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(META_API_TOKEN_HASH, tokenHash);
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(META_API_TOKEN_CREATED_AT, createdAt);
  });

  return { token, createdAt };
}

export function revokeApiToken(db: DatabaseSync): void {
  withTransaction(db, () => {
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_API_TOKEN_HASH);
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_API_TOKEN_CREATED_AT);
  });
}

export function getUserByApiToken(
  db: DatabaseSync,
  rawToken: string | undefined,
): SessionUser | null {
  if (!rawToken || !rawToken.startsWith(API_TOKEN_PREFIX)) return null;
  const hashRow = db
    .prepare('SELECT value FROM app_meta WHERE key = ?')
    .get(META_API_TOKEN_HASH) as { value: string } | undefined;
  if (!hashRow?.value || hashRow.value.length !== 64) return null;

  const incomingHash = Buffer.from(hashToken(rawToken), 'hex');
  const storedHash = Buffer.from(hashRow.value, 'hex');
  if (incomingHash.length !== storedHash.length) return null;
  if (!crypto.timingSafeEqual(incomingHash, storedHash)) return null;

  const user = db.prepare('SELECT id, username FROM users WHERE id = 1').get() as
    { id: number; username: string } | undefined;
  return user ?? null;
}

function shouldUseSecureCookie(): boolean {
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

// Simple in-memory login rate limiter (10 failed attempts per IP per 15 min)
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

export function isLoginRateLimited(key: string, now = Date.now()): boolean {
  const recent = (failedAttempts.get(key) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length === 0) {
    failedAttempts.delete(key);
    return false;
  }
  failedAttempts.set(key, recent);
  return recent.length >= RATE_MAX_ATTEMPTS;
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
