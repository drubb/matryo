import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/lib/server/access.js';
import {
  clearFailedLogins,
  createApiToken,
  createFirstUser,
  createSession,
  getSessionUser,
  getUserByApiToken,
  hashToken,
  limitPasswordAttempts,
  type SessionUser,
} from '../src/lib/server/auth.js';
import { createEntry, deleteEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { cleanSearchIndex, compactDatabase, openDatabase } from '../src/lib/server/db.js';
import { DomainError } from '../src/lib/server/errors.js';
import { liveVersion, openEventStream } from '../src/lib/server/events.js';
import { createInvite, createResetLink, findLink, listInvites } from '../src/lib/server/links.js';
import { countResetData, resetInstance, type ResetOptions } from '../src/lib/server/reset.js';
import { createBackupTask } from '../src/lib/server/scheduled-backups.js';
import { startJob, withoutJobs } from '../src/lib/server/jobs.js';
import { addImage, convertStoredImages } from '../src/lib/server/image-uploads.js';
import { createBackup } from '../scripts/create-backup.mjs';
import { searchEntries } from '../src/lib/server/search.js';
import { updateSettings } from '../src/lib/server/settings.js';
import { emptyTrash } from '../src/lib/server/trash.js';
import { getTrelloApiKey, setTrelloApiKey } from '../src/lib/server/trello.js';
import { listUsers, updateUser } from '../src/lib/server/users.js';
import { POST } from '../src/routes/api/admin/reset/+server.js';
import { actorOf, addUser, openTestDb, UNDO_V22 } from './helpers.js';

const STAMP = '2026-01-01T00-00-00-000Z';
const KEEP_ALL: ResetOptions = {
  saveBackup: false,
  deleteUsers: false,
  deleteTokens: false,
  deleteBackups: false,
};

// The endpoint asks for the database itself
vi.mock('../src/lib/server/db.js', async (original) => ({
  ...(await original<typeof import('../src/lib/server/db.js')>()),
  getDb: () => db,
}));

let root: string;
let data: string;
let db: DatabaseSync;
let me: Actor;

const signIn = (user: Actor): SessionUser => getSessionUser(db, createSession(db, user.id))!.user;
const reset = (options: Partial<ResetOptions> = {}) =>
  resetInstance(db, signIn(me), { ...KEEP_ALL, ...options });
const add = (actor: Actor, title: string) =>
  createEntry(db, actor, getBoardDetail(db, actor, 'root').columns[0].id, { type: 'card', title });
const write = (...names: string[]) => {
  for (const name of names) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'content');
  }
};
/** All files except the database, relative to the folder of this test. */
const files = () =>
  fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !/^matryo\.db(-wal|-shm)?$/.test(f.name))
    .map((f) => path.relative(root, path.join(f.parentPath, f.name)))
    .toSorted();
/** Whether a word is anywhere in the files of the database. */
const isStored = (word: string) =>
  ['', '-wal'].some((end) => fs.readFileSync(path.join(data, `matryo.db${end}`)).includes(word));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-reset-'));
  data = path.join(root, 'data');
  vi.stubEnv('DATABASE_PATH', path.join(data, 'matryo.db'));
  vi.stubEnv('BACKUP_DIR', path.join(root, 'elsewhere'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db, me } = openTestDb(path.join(data, 'matryo.db')));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the first admin', () => {
  it('is the only one who can reset the server', async () => {
    const other = addUser(db, 'other', 'admin');
    write('data/uploads/a.webp');
    await expect(resetInstance(db, signIn(other), KEEP_ALL)).rejects.toMatchObject({ status: 403 });
    expect(files()).toEqual(['data/uploads/a.webp']);
  });

  it('is the oldest active admin in databases from before', () => {
    const oldest = addUser(db, 'oldest', 'admin');
    const newer = addUser(db, 'newer', 'admin');
    updateUser(db, oldest.id, { disabled: false });
    // Other admins could still create a link for this account then
    const links = [oldest.id, newer.id].map((id) => createResetLink(db, id).token);
    db.exec(`
      ${UNDO_V22}
      UPDATE users SET disabled_at = datetime('now') WHERE id = ${me.id};
      ALTER TABLE users DROP COLUMN is_first_admin;
      PRAGMA user_version = 20;`);
    db.close();
    db = openDatabase(path.join(data, 'matryo.db'));
    const first = listUsers(db).filter((u) => u.isFirstAdmin);
    expect(first.map((u) => u.username)).toEqual(['oldest']);
    expect(links.map((token) => findLink(db, 'reset', token)?.userId)).toEqual([
      undefined,
      newer.id,
    ]);
    // Nobody else becomes one later
    updateUser(db, me.id, { disabled: false });
    expect(listUsers(db).filter((u) => u.isFirstAdmin)).toHaveLength(1);
  });

  it('has a limited number of guesses for the password', async () => {
    const guess = (status: number) =>
      limitPasswordAttempts(987, () => Promise.reject(new DomainError(status, 'no')));
    for (let i = 0; i < 9; i++) await expect(guess(403)).rejects.toMatchObject({ status: 403 });
    // The password was right here, so counting starts again
    await expect(guess(409)).rejects.toMatchObject({ status: 409 });
    for (let i = 0; i < 10; i++) await expect(guess(403)).rejects.toMatchObject({ status: 403 });
    await expect(guess(403)).rejects.toMatchObject({ status: 429 });
  });
});

describe('the endpoint', () => {
  const PASSWORD = 'a-long-password';
  let admin: SessionUser;

  beforeEach(async () => {
    db.close();
    fs.rmSync(data, { recursive: true });
    db = openDatabase(path.join(data, 'matryo.db'));
    admin = await createFirstUser(db, 'admin', PASSWORD);
    add(admin, 'Precious');
  });
  afterEach(() => clearFailedLogins(`account:${admin.id}`));

  const send = async (
    user: SessionUser | null,
    body: unknown,
    sessionTokenHash: string | null = 'x',
  ) => {
    const res = await POST({
      locals: { user, sessionTokenHash, tokenScope: null },
      request: new Request('http://localhost/api/admin/reset', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    } as unknown as Parameters<typeof POST>[0]);
    return { status: res.status, headers: res.headers, body: await res.json() };
  };
  const entries = () => countResetData(db).entries;

  it('refuses everybody but the first admin with a session and the right password', async () => {
    const body = { currentPassword: PASSWORD };
    const second = signIn(addUser(db, 'second', 'admin'));
    const user = signIn(addUser(db, 'user'));
    expect((await send(null, body)).status).toBe(401);
    expect((await send(user, body)).status).toBe(403);
    expect((await send(second, body)).status).toBe(403);
    // Without a session, it is an API token
    expect((await send(admin, body, null)).status).toBe(403);
    expect((await send(admin, {})).status).toBe(400);
    expect((await send(admin, { currentPassword: 'wrong' })).status).toBe(403);
    expect(entries()).toBe(1);
    expect(files()).toEqual([]);
  });

  it('stops after too many wrong passwords, even if the next one is right', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await send(admin, { currentPassword: 'wrong' })).status).toBe(403);
    }
    expect((await send(admin, { currentPassword: PASSWORD })).status).toBe(429);
    expect(entries()).toBe(1);
  });

  it('saves a backup and deletes nothing extra, unless it is told to', async () => {
    addUser(db, 'other');
    write('data/uploads/a.webp');
    const res = await send(admin, { currentPassword: PASSWORD });
    expect(res).toMatchObject({ status: 200, body: { isComplete: true } });
    expect(res.headers.get('clear-site-data')).toBe('"cache"');
    expect(files()).toEqual([`elsewhere/${res.body.backup}/uploads/a.webp`]);
    expect([entries(), listUsers(db).length]).toEqual([0, 2]);

    const all = { deleteUsers: true, deleteTokens: true, deleteBackups: true };
    expect((await send(admin, { currentPassword: PASSWORD, ...all })).status).toBe(200);
    expect(files()).toEqual([]);
    expect(listUsers(db).map((u) => u.username)).toEqual(['admin']);
  });
});

describe('a reset', () => {
  it('deletes the boards of everyone, but keeps accounts and tokens', async () => {
    const other = addUser(db, 'other');
    updateSettings(db, other, { language: 'de' });
    const sessions = [me, other].map((user) => createSession(db, user.id));
    const { token } = createApiToken(db, other.id, { name: 'Feed', scope: 'calendar' });
    createInvite(db, { role: 'user', note: 'Guest' });
    setTrelloApiKey(db, 'a'.repeat(32));
    for (const user of [me, other]) addComment(db, user, add(user, 'secretword').id, 'secretnote');
    deleteEntry(db, me, add(me, 'secrettrash').id);

    expect(await reset()).toEqual({ isComplete: true, backup: null });
    for (const word of ['secretword', 'secretnote', 'secrettrash']) {
      expect(isStored(word), word).toBe(false);
    }
    expect(sessions.map((s) => getSessionUser(db, s)?.user.username)).toEqual(['me', 'other']);
    expect(listUsers(db).map((u) => u.role)).toEqual(['admin', 'user']);
    expect(getUserByApiToken(db, token)?.scope).toBe('calendar');
    expect(listInvites(db)).toHaveLength(1);
    expect(getTrelloApiKey(db)).not.toBeNull();

    // Everyone starts with what a new account has, in their language
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const tables = ['entries', 'columns', 'templates', 'comments', 'trash', 'entry_search_docs'];
    expect(tables.map(count)).toEqual([2, 6, 2, 0, 0, 2]);
    const homes = [me, other].map(({ id }) => getBoardDetail(db, actorOf(db, id), 'root'));
    expect(homes[0].columns[0].title).toBe('To Do');
    expect(homes[1].columns[0].title).not.toBe('To Do');

    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    me = actorOf(db, me.id);
    add(me, 'Fresh');
    expect(searchEntries(db, me, 'fresh')).toHaveLength(1);
    db.exec(`INSERT INTO entries_fts (entries_fts) VALUES ('integrity-check')`);
  });

  it('empties tables that it does not know', async () => {
    db.exec(`CREATE TABLE future (entry_id TEXT); INSERT INTO future VALUES ('x');`);
    await reset();
    expect(db.prepare('SELECT * FROM future').all()).toEqual([]);
  });

  it('makes open pages load everything again', async () => {
    const sessionHash = hashToken(createSession(db, me.id));
    const since = liveVersion(me.id);
    const open = () =>
      openEventStream(db, actorOf(db, me.id), { sessionHash, client: null, since }).getReader();
    const before = open();
    await reset();
    let isDone = false;
    while (!isDone) isDone = (await before.read()).done;

    // The browser connects again on its own, with the last version it knows
    const after = open();
    await after.read(); // Only says that it is connected
    const { value } = await after.read();
    expect(new TextDecoder().decode(value)).toMatch(/"sidebar":true,"lostAccess":true/);
    await after.cancel();
  });

  it('deletes other accounts and their invites on request', async () => {
    const other = addUser(db, 'other', 'admin');
    const session = createSession(db, other.id);
    createInvite(db, { role: 'user', note: 'Guest' });
    const { token } = createApiToken(db, me.id, { name: 'Mine', scope: 'write' });
    await reset({ deleteUsers: true });
    expect(listUsers(db)).toMatchObject([{ id: me.id, isFirstAdmin: true }]);
    expect(getSessionUser(db, session)).toBeNull();
    expect(listInvites(db)).toEqual([]);
    expect(getUserByApiToken(db, token)).not.toBeNull();
    // IDs are not reused, so nothing left behind could go to somebody else
    expect(addUser(db, 'new').id).toBeGreaterThan(other.id);
  });

  it('deletes tokens on request', async () => {
    const other = addUser(db, 'other');
    const tokens = [me, other].map(
      ({ id }) => createApiToken(db, id, { name: 'Feed', scope: 'calendar' }).token,
    );
    setTrelloApiKey(db, 'a'.repeat(32));
    await reset({ deleteTokens: true });
    expect(tokens.map((token) => getUserByApiToken(db, token))).toEqual([null, null]);
    expect(getTrelloApiKey(db)).toBeNull();
    expect(listUsers(db)).toHaveLength(2);
  });

  it('deletes all files, and backups only on request', async () => {
    const own = [
      `data/backups/matryo-backup-${STAMP}/matryo.db.copy`,
      `data/backups/pre-import-${STAMP}.db`,
      `data/matryo.db.bak-v3-${STAMP}`,
      `elsewhere/matryo-scheduled-${STAMP}/uploads/a.webp`,
      `elsewhere/matryo-scheduled-${STAMP}.partial/uploads/a.webp`,
    ];
    const foreign = [
      'data/backups/holiday.zip',
      'data/other.txt',
      'elsewhere/matryo-notes/a.txt',
      'elsewhere/photo.png',
    ];
    const content = [
      'data/uploads/a.webp',
      'data/uploads/trash/1__b.webp',
      'data/uploads/files/c',
      'data/uploads/files/trash/1__d',
      'data/site-icons/e',
      'data/thumbnails/a.webp.webp',
    ];
    write(...own, ...foreign, ...content);
    await reset();
    expect(files()).toEqual([...own, ...foreign].toSorted());
    await reset({ deleteBackups: true });
    expect(files()).toEqual(foreign);
  });

  it('saves a complete backup first', async () => {
    add(me, 'Precious');
    write('data/uploads/a.webp');
    const { backup } = await reset({ saveBackup: true });
    expect(backup).toMatch(/^matryo-before-reset-[\dTZ-]+$/);
    expect(files()).toContain(`elsewhere/${backup}/uploads/a.webp`);
    const copy = openDatabase(path.join(root, 'elsewhere', backup!, 'matryo.db'));
    expect(searchEntries(copy, actorOf(copy, me.id), 'precious')).toHaveLength(1);
    copy.close();
    expect(searchEntries(db, actorOf(db, me.id), 'precious')).toEqual([]);

    // Deleting all backups includes this one, and there is no new one then
    expect(await reset({ saveBackup: true, deleteBackups: true })).toMatchObject({ backup: null });
    expect(files()).toEqual([]);
  });

  /** Runs something while the first file is copied to a backup. */
  const duringCopy = (run: () => unknown) => {
    const { copyFile } = fs.promises;
    vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(async (from, to) => {
      await copyFile(from, to);
      await run();
    });
  };
  const inBackup = (backup: string | null, query: string) => {
    const copy = openDatabase(path.join(root, 'elsewhere', backup!, 'matryo.db'));
    try {
      return searchEntries(copy, actorOf(copy, me.id), query).length;
    } finally {
      copy.close();
    }
  };

  it('has changes in its backup that were made while it was saved', async () => {
    write('data/uploads/a.webp');
    duringCopy(() => {
      add(me, 'Latecomer');
      write('data/uploads/files/late');
      fs.writeFileSync(path.join(data, 'uploads/a.webp'), 'converted image');
    });
    const { backup } = await reset({ saveBackup: true });
    expect(inBackup(backup, 'latecomer')).toBe(1);
    const saved = (name: string) =>
      fs.readFileSync(path.join(root, 'elsewhere', backup!, 'uploads', name), 'utf8');
    expect([saved('a.webp'), saved('files/late')]).toEqual(['converted image', 'content']);
    expect(files().filter((name) => name.startsWith('data/'))).toEqual([]);
  });

  it('cannot be started again while it is running', async () => {
    write('data/uploads/a.webp');
    const second = vi.fn();
    duringCopy(() => reset().catch(second));
    await reset({ saveBackup: true });
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    // Also after one that failed
    fs.rmSync(path.join(root, 'elsewhere'), { recursive: true });
    write('elsewhere');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(reset({ saveBackup: true })).rejects.toMatchObject({ status: 500 });
    expect(await reset()).toMatchObject({ isComplete: true });
  });

  it('finds all files if the database is a symbolic link', async () => {
    const link = path.join(data, 'matryo.db');
    const disk = path.join(root, 'disk');
    db.close();
    fs.mkdirSync(disk);
    fs.renameSync(link, path.join(disk, 'real.db'));
    fs.symlinkSync(path.join(disk, 'real.db'), link);
    db = openDatabase(link);
    add(me, 'Precious');
    write('data/uploads/a.webp');
    const { backup } = await reset({ saveBackup: true });
    expect(files()).toContain(`elsewhere/${backup}/uploads/a.webp`);
    expect(inBackup(backup, 'precious')).toBe(1);

    write(`disk/backups/pre-import-${STAMP}.db`, `data/matryo.db.bak-v3-${STAMP}`);
    await reset({ deleteBackups: true });
    expect(files().filter((name) => !name.startsWith('disk/real.db'))).toEqual([]);
  });

  it('waits for a scheduled backup and deletes it too', async () => {
    write('data/uploads/a.webp');
    const dir = path.join(root, 'elsewhere');
    const dbPath = path.join(data, 'matryo.db');
    const other = vi.fn();
    add(me, 'Precious');
    const resetting = await new Promise<{ done: ReturnType<typeof reset> }>((resolve) => {
      duringCopy(() => {
        const done = reset({ deleteBackups: true });
        startJob('Test: another job', 1e9, other);
        expect(countResetData(db).entries).toBe(1);
        resolve({ done });
      });
      const task = createBackupTask({ dbPath, dir, intervalMs: 1e9, keep: 9 });
      startJob('Test: scheduled backup', 1e9, task);
    });
    expect(other).not.toHaveBeenCalled();
    expect(await resetting.done).toMatchObject({ isComplete: true });
    expect(files()).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(other).toHaveBeenCalledOnce();
  });

  it('deletes a backup that was completed under another name in the meantime', async () => {
    const name = `elsewhere/matryo-backup-${STAMP}`;
    write(`${name}.partial/uploads/a.webp`);
    const { rm } = fs.promises;
    vi.spyOn(fs.promises, 'rm').mockImplementationOnce((file, options) => {
      fs.renameSync(path.join(root, `${name}.partial`), path.join(root, name));
      return rm(file, options);
    });
    expect(await reset({ deleteBackups: true })).toMatchObject({ isComplete: true });
    expect(files()).toEqual([]);
  });

  it('makes a backup in another process fail instead of leaving files out', async () => {
    write('data/uploads/a.webp', 'data/uploads/b.webp');
    const options = {
      dbPath: path.join(data, 'matryo.db'),
      outRoot: path.join(root, 'manual'),
      prefix: 'matryo-backup-',
    };
    duringCopy(() => reset());
    await expect(createBackup(options)).rejects.toThrow('was reset');
    expect(files()).toEqual([]);
    // Later ones are not affected
    await createBackup(options);
    expect(fs.readdirSync(options.outRoot)).toHaveLength(1);
  });

  it('follows links to folders on another disk, and keeps the links', async () => {
    write('disk/files/c', 'disk/files/trash/1__d', 'data/uploads/a.webp');
    fs.symlinkSync(path.join(root, 'disk/files'), path.join(data, 'uploads/files'));
    const { backup } = await reset({ saveBackup: true });
    expect(files()).toEqual(
      ['a.webp', 'files/c', 'files/trash/1__d'].map(
        (name) => `elsewhere/${backup}/uploads/${name}`,
      ),
    );
    expect(fs.lstatSync(path.join(data, 'uploads/files')).isSymbolicLink()).toBe(true);
  });

  it('leaves no old image behind that is converted or made smaller meanwhile', async () => {
    const id = '11111111-2222-4333-8444-555555555555';
    const fresh = 'data/uploads/99999999-2222-4333-8444-555555555555.webp';
    write(`data/uploads/${id}.webp`);
    const { rm } = fs.promises;
    vi.spyOn(fs.promises, 'rm').mockImplementationOnce(async (file, options) => {
      await rm(file, options);
      write(`data/thumbnails/${id}.webp.webp`, `data/uploads/trash/1__${id}.webp`, fresh);
    });
    expect(await reset()).toMatchObject({ isComplete: true });
    expect(files()).toEqual([fresh]);
  });

  it('has its backup on the disk before it deletes the originals', async () => {
    write('data/uploads/a.webp');
    const flushed: string[] = [];
    const { open } = fs.promises;
    vi.spyOn(fs.promises, 'open').mockImplementation(async (file, ...rest) => {
      const handle = await open(file, ...rest);
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        await sync();
        expect(files()).toContain('data/uploads/a.webp');
        flushed.push(path.basename(String(file)));
      };
      return handle;
    });
    await reset({ saveBackup: true });
    expect(flushed).toEqual(['a.webp']);
  });

  it('stops the conversion of images after the current one', async () => {
    const dir = path.join(data, 'uploads');
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    for (let i = 0; i < 3; i++) await addImage(db, me.id, pixel);
    db.exec('DELETE FROM converted_uploads');
    const before = fs.readdirSync(dir).length;
    expect(before).toBe(3);
    let resetting: ReturnType<typeof reset> | undefined;
    const { readFile } = fs.promises;
    const read = vi.spyOn(fs.promises, 'readFile').mockImplementationOnce((...args) => {
      resetting = reset();
      return readFile(...args);
    });
    let converting: Promise<unknown> | undefined;
    startJob('Test: conversion', 1e9, () => (converting = convertStoredImages(db)));
    await vi.waitFor(() => expect(resetting).toBeDefined());
    expect(await resetting).toMatchObject({ isComplete: true });
    await converting;
    expect(read).toHaveBeenCalledOnce();
    expect(files()).toEqual([]);
  });

  it('works without a folder of backups that cannot be read, and tells about it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    add(me, 'Precious');
    write('elsewhere', `data/backups/pre-import-${STAMP}.db`); // A file instead of a folder
    expect(countResetData(db).backups).toBe(1);
    expect(logged).toHaveBeenCalledOnce();
    expect(await reset({ deleteBackups: true })).toMatchObject({ isComplete: false });
    expect(files()).toEqual(['elsewhere']);
    expect(countResetData(db).entries).toBe(0);
  });

  it('deletes nothing if the backup fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    add(me, 'Precious');
    write('data/uploads/a.webp', 'elsewhere'); // A file where the folder should be
    await expect(reset({ saveBackup: true, deleteUsers: true })).rejects.toMatchObject({
      status: 500,
    });
    expect(logged).toHaveBeenCalledOnce();
    expect(files()).toEqual(['data/uploads/a.webp', 'elsewhere']);
    expect(searchEntries(db, me, 'precious')).toHaveLength(1);
  });

  it('deletes nothing if the backup fails at the very end', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    add(me, 'Precious');
    write('data/uploads/a.webp');
    duringCopy(() => fs.rmSync(path.join(root, 'elsewhere'), { recursive: true }));
    await expect(reset({ saveBackup: true })).rejects.toMatchObject({ status: 500 });
    expect(files()).toEqual(['data/uploads/a.webp']);
    expect(searchEntries(db, me, 'precious')).toHaveLength(1);
  });

  it('knows how much it would delete', () => {
    const other = addUser(db, 'other');
    add(me, 'A');
    add(other, 'B');
    createApiToken(db, other.id, { name: 'Feed', scope: 'calendar' });
    createInvite(db, { role: 'user', note: '' });
    write(`data/backups/pre-import-${STAMP}.db`, 'data/backups/holiday.zip');
    expect(countResetData(db)).toEqual({
      entries: 2,
      otherUsers: 1,
      invites: 1,
      tokens: 1,
      hasTrelloKey: false,
      backups: 1,
    });
  });

  it('tells if a file could not be deleted', async () => {
    write('data/uploads/a.webp', 'data/uploads/b.webp');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(fs.promises, 'rm').mockRejectedValueOnce(new Error('EACCES'));
    expect((await reset()).isComplete).toBe(false);
    expect(logged).toHaveBeenCalledOnce();
    expect(files()).toHaveLength(1);
  });
});

describe('deleted cards', () => {
  const addAndDelete = () => {
    const ids = Array.from({ length: 40 }, (_, i) => {
      const card = add(me, `secrettitle${i}`);
      addComment(db, me, card.id, `secretcomment${i}`);
      return card.id;
    });
    for (const id of ids) deleteEntry(db, me, id);
    emptyTrash(db, me);
  };
  const isLeft = () => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    return [isStored('secrettitle'), isStored('secretcomment')];
  };

  it('leave nothing in the database file after the cleanup', async () => {
    addAndDelete();
    const stays = add(me, 'Stays').id;
    updateEntry(db, me, stays, { title: 'Stays here' });
    // The search index still has some of them
    expect(isLeft()).toContain(true);
    await withoutJobs(() => cleanSearchIndex(db));
    expect(isLeft()).toContain(true);
    await cleanSearchIndex(db);
    expect(isLeft()).toEqual([false, false]);
    expect(isStored('Stays')).toBe(true);
    expect(searchEntries(db, me, 'stays')).toHaveLength(1);
    db.exec(`INSERT INTO entries_fts (entries_fts) VALUES ('integrity-check')`);
  });

  it('can be removed while others work', async () => {
    addAndDelete();
    const cleanup = cleanSearchIndex(db);
    const card = add(me, 'Meanwhile').id;
    await cleanup;
    expect(isLeft()).toEqual([false, false]);
    expect(searchEntries(db, me, 'meanwhile').map((e) => e.id)).toEqual([card]);
    db.exec(`INSERT INTO entries_fts (entries_fts) VALUES ('integrity-check')`);
  });

  it('are removed from databases of earlier versions', async () => {
    db.exec('PRAGMA secure_delete = OFF;');
    addAndDelete();
    expect(isLeft()).toEqual([true, true]);
    db.exec(`${UNDO_V22}
      ALTER TABLE users DROP COLUMN is_first_admin; PRAGMA user_version = 20;`);
    db.close();
    db = openDatabase(path.join(data, 'matryo.db'));
    expect(isLeft()).toEqual([false, false]);
    addAndDelete();
    await cleanSearchIndex(db);
    compactDatabase(db);
    expect(isLeft()).toEqual([false, false]);
  });
});
