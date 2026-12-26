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
  generateApiToken,
  getApiTokenStatus,
  getSessionUser,
  getUserByApiToken,
  hasAnyUser,
  hashToken,
  isLoginRateLimited,
  recordFailedLogin,
  revokeApiToken,
  SetupAlreadyCompletedError,
  updateUserAccount,
  verifySetupCode,
} from '../src/lib/server/auth.js';
import { DomainError } from '../src/lib/server/errors.js';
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

    // Updating password invalidates other sessions AND revokes API token by default
    const apiToken = generateApiToken(db, 1);
    expect(getUserByApiToken(db, apiToken.token)).toMatchObject({ id: 1, username: 'Alice2' });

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
    expect(getApiTokenStatus(db, 1)).toEqual({ hasToken: false, createdAt: null });

    // Caller can explicitly opt out of revoking the API token on password change
    const keptToken = generateApiToken(db, 1);
    await updateUserAccount(
      db,
      user.id,
      'brand-new-secret-pass',
      { newPassword: 'third-secret-pass-ok', revokeApiToken: false },
      currentHash,
    );
    expect(getUserByApiToken(db, keptToken.token)).toMatchObject({ id: 1, username: 'Alice2' });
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

  it('generates, verifies, rotates, and revokes hashed API bearer tokens', async () => {
    const db = openDatabase(':memory:');
    const user = await createFirstUser(db, 'Alice', 'super-secret-pass');
    expect(getApiTokenStatus(db, 1)).toEqual({ hasToken: false, createdAt: null });

    const first = generateApiToken(db, 1);
    expect(first.token.startsWith('mtr_')).toBe(true);
    expect(getApiTokenStatus(db, 1).hasToken).toBe(true);
    expect(getApiTokenStatus(db, 1).createdAt).toBe(first.createdAt);

    // Raw token must never be stored
    const stored = db.prepare('SELECT token_hash AS value FROM api_tokens').get() as {
      value: string;
    };
    expect(stored.value).toBe(hashToken(first.token));
    expect(stored.value).not.toBe(first.token);

    expect(getUserByApiToken(db, first.token)).toEqual(user);
    expect(getUserByApiToken(db, 'mtr_invalid')).toBeNull();
    expect(getUserByApiToken(db, undefined)).toBeNull();

    // Rotating replaces the previous token immediately
    const second = generateApiToken(db, 1);
    expect(second.token).not.toBe(first.token);
    expect(getUserByApiToken(db, first.token)).toBeNull();
    expect(getUserByApiToken(db, second.token)).toEqual(user);

    // Revoking clears access
    revokeApiToken(db, 1);
    expect(getApiTokenStatus(db, 1)).toEqual({ hasToken: false, createdAt: null });
    expect(getUserByApiToken(db, second.token)).toBeNull();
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
