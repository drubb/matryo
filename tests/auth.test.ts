import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../src/lib/server/db.js';
import {
  authenticateUser,
  clearFailedLogins,
  createSession,
  createFirstUser,
  deleteSessionByHash,
  ensureSetupCode,
  createApiToken,
  getSessionUser,
  getUserByApiToken,
  hasAnyUser,
  hashToken,
  isLoginRateLimited,
  recordFailedLogin,
  listApiTokens,
  revokeApiToken,
  SetupAlreadyCompletedError,
  updateUserAccount,
  verifySetupCode,
} from '../src/lib/server/auth.js';
import { DomainError } from '../src/lib/server/errors.js';
import { createApiTokenSchema } from '../src/lib/server/schemas.js';
import { insertUser } from '../src/lib/server/workspace.js';

describe('auth', () => {
  it('allows setup only once and verifies passwords securely', async () => {
    const db = openDatabase(':memory:');
    expect(hasAnyUser(db)).toBe(false);

    const user = await createFirstUser(db, 'Alice', 'super-secret-pass');
    expect(user).toMatchObject({ id: 1, username: 'Alice' });
    expect(hasAnyUser(db)).toBe(true);

    // Second setup attempt must fail
    await expect(createFirstUser(db, 'Bob', 'another-secret-pass')).rejects.toThrow(
      SetupAlreadyCompletedError,
    );

    // Raw password must not be stored; uses argon2id PHC format
    const row = db.prepare('SELECT password_hash FROM users WHERE id = 1').get() as {
      password_hash: string;
    };
    expect(row.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
    expect(row.password_hash).not.toContain('super-secret-pass');

    // Case-insensitive username login
    expect(await authenticateUser(db, 'alice', 'super-secret-pass')).toMatchObject({
      id: 1,
      username: 'Alice',
    });
    expect(await authenticateUser(db, 'alice', 'wrong-password')).toBeNull();
    expect(await authenticateUser(db, 'nobody', 'super-secret-pass')).toBeNull();
  });

  it('stores hashed session tokens and supports invalidation', async () => {
    const db = openDatabase(':memory:');
    const user = await createFirstUser(db, 'Alice', 'super-secret-pass');

    const rawToken = createSession(db, user.id);
    const stored = db.prepare('SELECT token_hash FROM sessions').get() as { token_hash: string };

    expect(stored.token_hash).toBe(hashToken(rawToken));
    expect(stored.token_hash).not.toBe(rawToken);

    const session = getSessionUser(db, rawToken);
    expect(session?.user).toEqual(user);

    deleteSessionByHash(db, session!.tokenHash);
    expect(getSessionUser(db, rawToken)).toBeNull();
  });

  it('rate-limits repeated failed logins', () => {
    const ip = 'test-ip-rate-limit';
    clearFailedLogins(ip);
    const now = 1_000_000;

    for (let i = 0; i < 9; i++) {
      recordFailedLogin(ip, now + i * 10);
      expect(isLoginRateLimited(ip, now + i * 10)).toBe(false);
    }

    recordFailedLogin(ip, now + 100);
    expect(isLoginRateLimited(ip, now + 100)).toBe(true);

    // Clears after success
    clearFailedLogins(ip);
    expect(isLoginRateLimited(ip, now + 100)).toBe(false);
  });

  it('updates username and password after verifying current password and revokes other sessions', async () => {
    const db = openDatabase(':memory:');
    const user = await createFirstUser(db, 'Alice', 'initial-secret-pass');
    const currentRaw = createSession(db, user.id);
    const otherRaw = createSession(db, user.id);
    const currentHash = hashToken(currentRaw);

    // Wrong current password must fail with 403 and change nothing
    try {
      await updateUserAccount(db, user.id, 'wrong-password', { username: 'Bob' }, currentHash);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).status).toBe(403);
    }
    expect(await authenticateUser(db, 'Alice', 'initial-secret-pass')).toMatchObject({
      id: 1,
      username: 'Alice',
    });

    // Updating username preserves sessions
    const renamed = await updateUserAccount(
      db,
      user.id,
      'initial-secret-pass',
      { username: '  Alice2  ' },
      currentHash,
    );
    expect(renamed).toMatchObject({ id: 1, username: 'Alice2' });
    expect(getSessionUser(db, currentRaw)?.user.username).toBe('Alice2');
    expect(getSessionUser(db, otherRaw)?.user.username).toBe('Alice2');

    // Updating password invalidates other sessions AND revokes all API tokens by default
    const extension = { name: 'Chrome', scope: 'extension' } as const;
    const apiToken = createApiToken(db, 1, extension);
    createApiToken(db, 1, { name: 'Script', scope: 'read' });
    expect(getUserByApiToken(db, apiToken.token)?.user).toMatchObject({
      id: 1,
      username: 'Alice2',
    });

    await updateUserAccount(
      db,
      user.id,
      'initial-secret-pass',
      { newPassword: 'brand-new-secret-pass' },
      currentHash,
    );
    expect(await authenticateUser(db, 'Alice2', 'initial-secret-pass')).toBeNull();
    expect(await authenticateUser(db, 'Alice2', 'brand-new-secret-pass')).toMatchObject({
      id: 1,
      username: 'Alice2',
    });
    expect(getSessionUser(db, currentRaw)?.user.username).toBe('Alice2');
    expect(getSessionUser(db, otherRaw)).toBeNull();
    expect(getUserByApiToken(db, apiToken.token)).toBeNull();
    expect(listApiTokens(db, 1)).toEqual([]);

    // Caller can explicitly opt out of revoking the API tokens on password change
    const keptToken = createApiToken(db, 1, extension);
    await updateUserAccount(
      db,
      user.id,
      'brand-new-secret-pass',
      { newPassword: 'third-secret-pass-ok', revokeApiTokens: false },
      currentHash,
    );
    expect(getUserByApiToken(db, keptToken.token)?.user).toMatchObject({
      id: 1,
      username: 'Alice2',
    });
  });

  it('transparently upgrades legacy scrypt hashes to argon2id on login', async () => {
    const db = openDatabase(':memory:');
    const salt = crypto.randomBytes(16).toString('hex');
    const legacyHash = `scrypt$${salt}$${crypto.scryptSync('legacy-pass', salt, 64).toString('hex')}`;
    insertUser(db, { username: 'Legacy', passwordHash: legacyHash, role: 'admin' });

    expect(await authenticateUser(db, 'legacy', 'wrong')).toBeNull();
    const stillLegacy = db.prepare('SELECT password_hash FROM users WHERE id = 1').get() as {
      password_hash: string;
    };
    expect(stillLegacy.password_hash.startsWith('scrypt$')).toBe(true);

    expect(await authenticateUser(db, 'legacy', 'legacy-pass')).toMatchObject({
      id: 1,
      username: 'Legacy',
    });
    const upgraded = db.prepare('SELECT password_hash FROM users WHERE id = 1').get() as {
      password_hash: string;
    };
    expect(upgraded.password_hash.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
    expect(await authenticateUser(db, 'legacy', 'legacy-pass')).toMatchObject({
      id: 1,
      username: 'Legacy',
    });
  });

  it('creates, verifies, and revokes several API tokens, and stores only hashes', async () => {
    const db = openDatabase(':memory:');
    const user = await createFirstUser(db, 'Alice', 'super-secret-pass');
    const other = insertUser(db, { username: 'Bob', passwordHash: 'x', role: 'user' });
    const chrome = createApiToken(db, 1, { name: 'Chrome', scope: 'extension' });
    const script = createApiToken(db, 1, {
      name: 'Script',
      scope: 'read',
      expiresAt: '2999-12-31T22:59:59.000Z',
    });
    expect(chrome.token).toMatch(/^mtr_.{40,}$/);
    expect(getUserByApiToken(db, chrome.token)).toEqual({
      user: { ...user, tokenName: 'Chrome' },
      scope: 'extension',
    });
    expect(getUserByApiToken(db, script.token)).toEqual({
      user: { ...user, tokenName: 'Script' },
      scope: 'read',
    });
    expect(getUserByApiToken(db, 'mtr_invalid')).toBeNull();
    expect(getUserByApiToken(db, undefined)).toBeNull();

    const list = listApiTokens(db, 1);
    expect(list).toMatchObject([
      { name: 'Script', scope: 'read', expiresAt: '2999-12-31 22:59:59', isExpired: false },
      { name: 'Chrome', scope: 'extension', expiresAt: null, isExpired: false },
    ]);
    const stored = JSON.stringify([list, db.prepare('SELECT * FROM api_tokens').all()]);
    expect(stored).toContain(hashToken(chrome.token));
    expect(stored).not.toContain(chrome.token);
    expect(JSON.stringify(list)).not.toContain(hashToken(chrome.token));

    // Revoking one leaves the others alone, and nobody can revoke those of somebody else
    expect(() => revokeApiToken(db, other, script.id)).toThrow(/not found/);
    revokeApiToken(db, 1, chrome.id);
    expect(getUserByApiToken(db, chrome.token)).toBeNull();
    expect(getUserByApiToken(db, script.token)).toEqual({
      user: { ...user, tokenName: 'Script' },
      scope: 'read',
    });
  });

  it('refuses expired API tokens but keeps them in the list', () => {
    const db = openDatabase(':memory:');
    const id = insertUser(db, { username: 'Alice', passwordHash: 'x', role: 'admin' });
    const { token } = createApiToken(db, id, {
      name: 'Old',
      scope: 'write',
      expiresAt: new Date(Date.now() - 2000).toISOString(),
    });
    expect(getUserByApiToken(db, token)).toBeNull();
    expect(listApiTokens(db, id)).toMatchObject([{ isExpired: true, lastUsedAt: null }]);
    const parse = (expiresAt: unknown) =>
      createApiTokenSchema.safeParse({ name: 'x', scope: 'read', expiresAt }).success;
    expect([undefined, null, '2999-01-01T00:00:00Z'].map(parse)).toEqual([true, true, true]);
    expect(['2020-01-01T00:00:00Z', '2999-01-01', 'soon'].map(parse)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('notes the last use of an API token at most once an hour', () => {
    const db = openDatabase(':memory:');
    const id = insertUser(db, { username: 'Alice', passwordHash: 'x', role: 'admin' });
    const { token } = createApiToken(db, id, { name: 'x', scope: 'read' });
    const lastUse = () => listApiTokens(db, id)[0].lastUsedAt;
    const setLastUse = (offset: string) => {
      db.prepare(`UPDATE api_tokens SET last_used_at = datetime('now', ?)`).run(offset);
      return lastUse();
    };
    expect(lastUse()).toBeNull();
    getUserByApiToken(db, token);
    expect(lastUse()).not.toBeNull();
    const recent = setLastUse('-59 minutes');
    getUserByApiToken(db, token);
    expect(lastUse()).toBe(recent);
    const old = setLastUse('-61 minutes');
    getUserByApiToken(db, token);
    expect(lastUse()! > old!).toBe(true);
  });

  it('protects first-run setup with a hashed one-time setup code and clears it after setup', async () => {
    const db = openDatabase(':memory:');
    const prevEnv = process.env.MATRYO_SETUP_CODE;
    const g = globalThis as typeof globalThis & { __matryoSetupCodeLogged?: string };
    const prevGlobal = g.__matryoSetupCodeLogged;
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      delete process.env.MATRYO_SETUP_CODE;
      delete g.__matryoSetupCodeLogged;

      ensureSetupCode(db);
      const generated = g.__matryoSetupCodeLogged!;
      expect(generated).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

      // Plaintext code must not be stored in app_meta
      const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get('setup_code_hash') as {
        value: string;
      };
      expect(row.value).not.toContain(generated.replaceAll('-', ''));

      // Accepts formatted, lowercase, and hyphenless forms
      expect(verifySetupCode(db, generated)).toBe(true);
      expect(verifySetupCode(db, generated.toLowerCase().replaceAll('-', ''))).toBe(true);
      expect(verifySetupCode(db, 'WRONG-CODE-HERE')).toBe(false);
      expect(verifySetupCode(db, '')).toBe(false);

      // Supports MATRYO_SETUP_CODE env override
      process.env.MATRYO_SETUP_CODE = 'my-custom-code';
      ensureSetupCode(db);
      expect(verifySetupCode(db, 'my-custom-code')).toBe(true);
      expect(verifySetupCode(db, generated)).toBe(false);

      // Cleared once the single user is created
      await createFirstUser(db, 'Alice', 'super-secret-pass');
      const cleared = db.prepare('SELECT value FROM app_meta WHERE key = ?').get('setup_code_hash');
      expect(cleared).toBeUndefined();
      expect(verifySetupCode(db, 'my-custom-code')).toBe(false);
    } finally {
      logSpy.mockRestore();
      if (prevEnv === undefined) delete process.env.MATRYO_SETUP_CODE;
      else process.env.MATRYO_SETUP_CODE = prevEnv;
      if (prevGlobal === undefined) delete g.__matryoSetupCodeLogged;
      else g.__matryoSetupCodeLogged = prevGlobal;
    }
  });
});
