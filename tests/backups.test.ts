import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackup } from '../scripts/create-backup.mjs';
import type { Actor } from '../src/lib/server/access.js';
import {
  clearFailedLogins,
  createApiToken,
  createFirstUser,
  createSession,
  getSessionUser,
  getUserByApiToken,
  hashToken,
  type SessionUser,
} from '../src/lib/server/auth.js';
import { deleteBackup, getBackupOverview, startBackup } from '../src/lib/server/backups.js';
import { createEntry, deleteEntry, getBoardDetail } from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { LATEST_SCHEMA_VERSION, openDatabase } from '../src/lib/server/db.js';
import { liveVersion, publicVersion } from '../src/lib/server/events.js';
import { createInvite, createResetLink } from '../src/lib/server/links.js';
import { resetInstance } from '../src/lib/server/reset.js';
import { removeRestoreLeftovers, startRestore } from '../src/lib/server/restore.js';
import { searchEntries } from '../src/lib/server/search.js';
import { deleteUser, listUsers } from '../src/lib/server/users.js';
import { DELETE } from '../src/routes/api/admin/backups/[name]/+server.js';
import { POST as RESTORE } from '../src/routes/api/admin/backups/[name]/restore/+server.js';
import { GET, POST } from '../src/routes/api/admin/backups/+server.js';
import { actorOf, addUser, openTestDb, UNDO_SINCE_V11 } from './helpers.js';

const STAMP = '2026-01-01T00-00-00-000Z';

// The endpoints ask for the database themselves
vi.mock('../src/lib/server/db.js', async (original) => ({
  ...(await original<typeof import('../src/lib/server/db.js')>()),
  getDb: () => db,
}));

let root: string;
let data: string;
let backups: string;
let db: DatabaseSync;
let me: Actor;
let session: string;

const add = (actor: Actor, title: string) =>
  createEntry(db, actor, getBoardDetail(db, actor, 'root').columns[0].id, { type: 'card', title });
const found = (query: string) => searchEntries(db, actorOf(db, me.id), query).length;
const write = (name: string, content = 'content') => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
/** Makes a folder look as if nothing had been written to it for a while. */
const age = (name: string) => {
  const dir = path.join(root, name);
  const long = new Date(Date.now() - 3_600_000);
  for (const item of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    fs.utimesSync(path.join(dir, item), long, long);
  }
  fs.utimesSync(dir, long, long);
};
const read = (name: string) => fs.readFileSync(path.join(root, name), 'utf8');
const exists = (name: string) => fs.existsSync(path.join(root, name));
/** What is next to the database, without the database itself. */
const dataFiles = () =>
  fs
    .readdirSync(data, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !/^matryo\.db(-wal|-shm)?$/.test(f.name))
    .map((f) => path.relative(data, path.join(f.parentPath, f.name)))
    .toSorted();

async function finished() {
  return vi.waitFor(
    async () => {
      const { task } = await getBackupOverview(db);
      if (!task || task.status === 'running') throw new Error('The task is still running');
      return task;
    },
    { timeout: 10_000, interval: 5 },
  );
}

/** Saves a backup and returns its name. */
async function save(): Promise<string> {
  const target = await createBackup({
    dbPath: path.join(data, 'matryo.db'),
    outRoot: backups,
    prefix: 'matryo-backup-',
  });
  return path.basename(target);
}

async function restore(name: string, saveBackup = false) {
  const admin = { id: me.id, sessionHash: hashToken(session) };
  await startRestore(db, admin, name, { saveBackup });
  return finished();
}

/** Runs something while the first file is copied. */
function duringCopy(run: () => unknown) {
  const { copyFile } = fs.promises;
  vi.spyOn(fs.promises, 'copyFile').mockImplementationOnce(async (from, to) => {
    await copyFile(from, to);
    await run();
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-backups-'));
  data = path.join(root, 'data');
  backups = path.join(root, 'backups');
  vi.stubEnv('DATABASE_PATH', path.join(data, 'matryo.db'));
  vi.stubEnv('BACKUP_DIR', backups);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  ({ db, me } = openTestDb(path.join(data, 'matryo.db')));
  session = createSession(db, me.id);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the list of backups', () => {
  it('has everything that Matryo has saved, and nothing else', async () => {
    const complete = await save();
    write(`data/backups/pre-import-2026-01-02T03-04-05-006Z.db`);
    write(`data/matryo.db.bak-v3-${STAMP}`);
    write(`backups/matryo-scheduled-${STAMP}.partial/matryo.db`);
    age(`backups/matryo-scheduled-${STAMP}.partial`);
    write('backups/matryo-scheduled-2026-01-01T01-00-00-000Z.partial/matryo.db');
    write(`backups/matryo-before-reset-${STAMP}/matryo.db`);
    write(`backups/holiday-photos/matryo.db`);
    write(`backups/matryo-backup-notes.txt`);
    fs.cpSync(path.join(backups, complete), path.join(backups, `matryo-scheduled-${STAMP}`), {
      recursive: true,
    });
    const newer = path.join(backups, `matryo-before-restore-${STAMP}`);
    fs.cpSync(path.join(backups, complete), newer, { recursive: true });
    const copy = new DatabaseSync(path.join(newer, 'matryo.db'));
    copy.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1}`);
    copy.close();

    const overview = await getBackupOverview(db);
    expect(overview).toMatchObject({ isComplete: true, folder: backups, schedule: null });
    expect(overview.backups[0]).toMatchObject({ name: complete, kind: 'manual' });
    expect(overview.backups[0].size).toBeGreaterThan(10_000);
    expect(overview.backups[1]).toMatchObject({ createdAt: '2026-01-02 03:04:05', size: 7 });
    expect(overview.backups.map((b) => `${b.kind} ${b.state}`).toSorted()).toEqual([
      'before-import database-only',
      'before-reset damaged',
      'before-restore newer',
      'before-update database-only',
      'manual complete',
      'scheduled complete',
      'scheduled partial',
      'scheduled saving',
    ]);
  });

  it('tells about the schedule and about folders that cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('BACKUP_INTERVAL_HOURS', '24');
    write('backups');
    expect(await getBackupOverview(db)).toMatchObject({
      backups: [],
      isComplete: false,
      schedule: { hours: 24, keep: 7 },
    });
    vi.stubEnv('BACKUP_INTERVAL_HOURS', '24h');
    expect(await getBackupOverview(db)).toMatchObject({ schedule: null });
  });
});

describe('the folders of backups', () => {
  it('are read once, even if a link leads to them', async () => {
    const real = path.join(root, 'disk');
    db.close();
    fs.renameSync(data, real);
    fs.symlinkSync(real, data);
    vi.stubEnv('BACKUP_DIR', '');
    db = openDatabase(path.join(data, 'matryo.db'));
    expect(db.location()).toBe(path.join(real, 'matryo.db'));
    backups = path.join(data, 'backups');
    const name = await save();
    expect((await getBackupOverview(db)).backups.map((b) => b.name)).toEqual([name]);
    await deleteBackup(db, name);
    expect((await getBackupOverview(db)).backups).toEqual([]);
  });

  it('can have copies of the same backup, which are shown once', async () => {
    const name = await save();
    const copy = path.join(data, 'backups', name);
    fs.cpSync(path.join(backups, name), copy, { recursive: true });
    expect((await getBackupOverview(db)).backups.map((b) => b.name)).toEqual([name]);
    // The copy is not deleted along with it
    await deleteBackup(db, name);
    expect([fs.readdirSync(backups), fs.existsSync(copy)]).toEqual([[], true]);
  });
});

describe('a new backup', () => {
  it('is saved in the background, one at a time', async () => {
    write('data/uploads/a.webp');
    let during: unknown;
    duringCopy(async () => {
      during = await getBackupOverview(db);
      expect(() => startBackup()).toThrow(expect.objectContaining({ status: 409 }));
    });
    expect(startBackup()).toMatchObject({ kind: 'create', status: 'running', backup: null });
    const task = await finished();
    expect(task).toMatchObject({ status: 'done', error: null });
    expect(task.backup).toMatch(/^matryo-backup-/);
    // The folder that is being written is no leftover
    expect(during).toMatchObject({ backups: [], task: { status: 'running' } });
    expect(exists(`backups/${task.backup}/uploads/a.webp`)).toBe(true);
  });

  it('is never reported as done without being in the list', async () => {
    const earlier = await save();
    write('data/uploads/a.webp');
    let answer: Promise<Awaited<ReturnType<typeof getBackupOverview>>> | undefined;
    const { open } = fs.promises;
    duringCopy(() => {
      // The task ends while the page waits for the details of the other backup
      vi.spyOn(fs.promises, 'open').mockImplementationOnce(async (...args) => {
        await finished();
        return open(...args);
      });
      answer = getBackupOverview(db);
    });
    startBackup();
    const { backup } = await finished();
    const { task, backups: shown } = await answer!;
    expect([task?.status, shown.map((b) => b.name)]).toEqual(['running', [earlier]]);
    expect((await getBackupOverview(db)).backups.map((b) => b.name)).toEqual([backup, earlier]);
  });

  it('fails if its folder is deleted, instead of losing the database', async () => {
    write('data/uploads/a.webp');
    write('data/uploads/files/b');
    duringCopy(() => fs.rmSync(backups, { recursive: true }));
    await expect(save()).rejects.toThrow('was deleted');
    expect(fs.readdirSync(backups)).toEqual([]);
  });

  it('tells if it failed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    write('backups');
    startBackup();
    expect(await finished()).toMatchObject({
      status: 'failed',
      error: 'The backup could not be saved. The server log has the details.',
    });
    expect(error).toHaveBeenCalled();
  });

  it('is complete before a reset starts', async () => {
    add(me, 'Precious');
    write('data/uploads/a.webp');
    const admin = getSessionUser(db, session)!.user;
    const nothing = { saveBackup: false, deleteUsers: false, deleteTokens: false };
    let resetting: Promise<unknown> | undefined;
    duringCopy(() => {
      resetting = resetInstance(db, admin, { ...nothing, deleteBackups: false });
      expect(found('precious')).toBe(1);
    });
    startBackup();
    const { backup, status } = await finished();
    await resetting;
    expect(status).toBe('done');
    expect(found('precious')).toBe(0);
    expect(exists(`backups/${backup}/uploads/a.webp`)).toBe(true);
  });
});

describe('deleting a backup', () => {
  it('removes only what is in the list', async () => {
    const name = await save();
    write('backups/other/file');
    write(`data/backups/pre-import-${STAMP}.db`);
    for (const wrong of ['other', '', '.', '..', `../backups/${name}`, `${name}/uploads`]) {
      await expect(deleteBackup(db, wrong)).rejects.toMatchObject({ status: 404 });
    }
    await deleteBackup(db, name);
    await deleteBackup(db, `pre-import-${STAMP}.db`);
    expect(fs.readdirSync(backups)).toEqual(['other']);
    expect((await getBackupOverview(db)).backups).toEqual([]);
  });
});

describe('deleting a backup in parts', () => {
  it('is not possible while it is being saved', async () => {
    const name = `matryo-scheduled-${STAMP}.partial`;
    write(`backups/${name}/uploads/a.webp`);
    await expect(deleteBackup(db, name)).rejects.toMatchObject({ status: 409 });
    expect(exists(`backups/${name}/uploads/a.webp`)).toBe(true);
    age(`backups/${name}`);
    await deleteBackup(db, name);
    expect(fs.readdirSync(backups)).toEqual([]);
  });

  it('cannot overlap with a restore, a new backup, or a reset', async () => {
    add(me, 'Precious');
    const name = await save();
    const other = await save();
    const { rm } = fs.promises;
    const errors: number[] = [];
    let resetting: Promise<unknown> | undefined;
    vi.spyOn(fs.promises, 'rm').mockImplementationOnce(async (file, options) => {
      for (const start of [() => restore(other), async () => startBackup()]) {
        await start().catch((err) => errors.push(err.status));
      }
      const admin = getSessionUser(db, session)!.user;
      const nothing = { saveBackup: false, deleteUsers: false, deleteTokens: false };
      resetting = resetInstance(db, admin, { ...nothing, deleteBackups: false });
      expect(found('precious')).toBe(1);
      return rm(file, options);
    });
    await deleteBackup(db, name);
    await resetting;
    expect(errors).toEqual([409, 409]);
    expect([fs.readdirSync(backups), found('precious')]).toEqual([[other], 0]);
  });

  it('leaves nothing that looks complete if it fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const name = await save();
    vi.spyOn(fs.promises, 'rm').mockRejectedValueOnce(new Error('busy'));
    await expect(deleteBackup(db, name)).rejects.toMatchObject({ status: 500 });
    expect(fs.readdirSync(backups)).toEqual([`${name}.partial`]);
    await expect(restore(name)).rejects.toMatchObject({ status: 404 });
  });
});

describe('restoring a backup', () => {
  it('brings back the data and files of everyone', async () => {
    const other = addUser(db, 'other');
    addComment(db, me, add(me, 'Oldcard').id, 'oldcomment');
    add(other, 'Othercard');
    deleteEntry(db, me, add(me, 'Trashed').id);
    write('data/uploads/same.webp', 'same');
    write('data/uploads/changed.webp', 'original');
    write('data/uploads/removed.webp', 'removed');
    write('data/uploads/files/attached', 'attached');
    const before = listUsers(db);
    const name = await save();

    deleteUser(db, other.id);
    const late = addUser(db, 'late');
    add(me, 'Newcard');
    fs.rmSync(path.join(data, 'uploads/removed.webp'));
    fs.rmSync(path.join(data, 'uploads/files'), { recursive: true });
    write('data/uploads/changed.webp', 'converted image');
    write('data/uploads/new.webp');
    write('data/thumbnails/new.webp');
    const version = liveVersion(me.id);

    expect(await restore(name)).toMatchObject({ status: 'done', isComplete: true, backup: null });
    expect([found('oldcomment'), found('newcard')]).toEqual([1, 0]);
    expect(searchEntries(db, actorOf(db, other.id), 'othercard')).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM trash').get()).toEqual({ n: 1 });
    expect(listUsers(db).map((u) => u.username)).toEqual(before.map((u) => u.username));
    expect(dataFiles()).toEqual([
      'uploads/changed.webp',
      'uploads/files/attached',
      'uploads/removed.webp',
      'uploads/same.webp',
    ]);
    expect(read('data/uploads/changed.webp')).toBe('original');
    expect(liveVersion(me.id)).not.toBe(version);

    // The database works as before
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    db.exec("INSERT INTO entries_fts (entries_fts) VALUES ('integrity-check')");
    add(actorOf(db), 'Aftercard');
    expect(found('aftercard')).toBe(1);
    // Nothing that still has the ID of a deleted account can belong to a new one
    expect(addUser(db, 'next').id).toBeGreaterThan(late.id);
    expect(fs.readFileSync(path.join(data, 'matryo.db')).includes('Newcard')).toBe(false);
  });

  it('signs everyone out but the first admin, who keeps the password', async () => {
    const other = addUser(db, 'other');
    db.exec("UPDATE users SET password_hash = 'old'");
    const old = createSession(db, other.id);
    const token = createApiToken(db, other.id, { name: 'x', scope: 'read' }).token;
    createResetLink(db, other.id);
    createInvite(db, { role: 'user', note: 'x' });
    const name = await save();
    db.exec("UPDATE users SET password_hash = 'new'; DELETE FROM api_tokens;");
    const current = createSession(db, other.id);

    await restore(name);
    expect([old, current].map((s) => getSessionUser(db, s))).toEqual([null, null]);
    expect(getSessionUser(db, session)?.user).toMatchObject({ id: me.id, isFirstAdmin: true });
    expect(db.prepare('SELECT password_hash AS p FROM users ORDER BY id').all()).toEqual([
      { p: 'new' },
      { p: 'old' },
    ]);
    expect(getUserByApiToken(db, token)).not.toBeNull();
    expect(db.prepare('SELECT * FROM account_links').all()).toEqual([]);
  });

  it('never signs the first admin in to another account', async () => {
    const bob = addUser(db, 'bob');
    db.exec(`UPDATE users SET password_hash = 'old-' || username`);
    const name = await save();
    const copy = new DatabaseSync(path.join(backups, name, 'matryo.db'));
    copy.exec(`${UNDO_SINCE_V11} PRAGMA user_version = 10;`);
    copy.close();
    // Updating the backup marks the other account, which was the only admin then
    db.exec(`
      UPDATE users SET password_hash = 'new-' || username;
      UPDATE users SET is_first_admin = 0, role = 'user' WHERE id = ${me.id};
      UPDATE users SET is_first_admin = 1, role = 'admin' WHERE id = ${bob.id};`);
    const theirs = session;
    session = createSession(db, bob.id);
    await startRestore(db, { id: bob.id, sessionHash: hashToken(session) }, name, {
      saveBackup: false,
    });
    expect(await finished()).toMatchObject({ status: 'done' });
    expect(getSessionUser(db, session)?.user).toMatchObject({ id: bob.id, isFirstAdmin: true });
    expect(getSessionUser(db, theirs)).toBeNull();
    const users = db.prepare('SELECT password_hash AS p, role, is_first_admin AS f FROM users');
    expect(users.all()).toEqual([
      { p: 'old-me', role: 'admin', f: 0 },
      { p: 'new-bob', role: 'admin', f: 1 },
    ]);
  });

  it('refuses a backup without the account of the first admin', async () => {
    const name = await save();
    add(me, 'Newcard');
    const file = path.join(backups, name, 'matryo.db');
    const copy = new DatabaseSync(file);
    // The same ID in another installation
    copy.exec(`UPDATE users SET created_at = '2020-01-01 00:00:00'`);
    copy.close();
    expect(await restore(name, true)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('Your account is not in this backup'),
    });
    expect([found('newcard'), fs.readdirSync(backups)]).toEqual([1, [name]]);
  });

  it('makes open public pages load everything again', async () => {
    const board = createEntry(db, me, getBoardDetail(db, me, 'root').columns[0].id, {
      type: 'board',
      title: 'Public',
    });
    const before = publicVersion(board.id);
    await restore(await save());
    expect(publicVersion(board.id)).not.toBe(before);
  });

  it('saves the current data first, with changes from the meantime', async () => {
    write('data/uploads/a.webp');
    write('data/uploads/old.webp');
    const name = await save();
    fs.rmSync(path.join(data, 'uploads/old.webp'));
    add(me, 'Newcard');
    duringCopy(() => {
      add(me, 'Latecomer');
      write('data/uploads/late.webp');
    });
    const { backup } = await restore(name, true);
    expect(backup).toMatch(/^matryo-before-restore-/);
    expect([found('newcard'), found('latecomer')]).toEqual([0, 0]);
    // Without the file that only the restored backup has
    expect(fs.readdirSync(path.join(backups, backup!, 'uploads')).toSorted()).toEqual([
      'a.webp',
      'late.webp',
    ]);

    expect(await restore(backup!)).toMatchObject({ status: 'done', isComplete: true });
    expect([found('newcard'), found('latecomer')]).toEqual([1, 1]);
    expect(dataFiles()).toEqual(['uploads/a.webp', 'uploads/late.webp']);
  });

  it('updates backups of earlier versions', async () => {
    add(me, 'Oldcard');
    const name = await save();
    const file = path.join(backups, name, 'matryo.db');
    const copy = new DatabaseSync(file);
    copy.exec(`${UNDO_SINCE_V11} PRAGMA user_version = 10;`);
    copy.close();
    const original = fs.readFileSync(file);
    add(me, 'Newcard');
    expect(await restore(name)).toMatchObject({ status: 'done', isComplete: true });
    expect([found('oldcard'), found('newcard')]).toEqual([1, 0]);
    expect(getSessionUser(db, session)?.user.isFirstAdmin).toBe(true);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({
      user_version: LATEST_SCHEMA_VERSION,
    });
    // The backup itself stays as it was
    expect(fs.readFileSync(file).equals(original)).toBe(true);
    expect(dataFiles()).toEqual([]);
  });

  it('changes nothing if the backup is damaged or cannot be copied', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    write('data/uploads/a.webp');
    write('data/uploads/b.webp');
    const name = await save();
    fs.rmSync(path.join(data, 'uploads'), { recursive: true });
    write('data/uploads/new.webp');
    add(me, 'Newcard');

    const { rename } = fs.promises;
    const failing = vi.spyOn(fs.promises, 'rename').mockImplementation((from, to) => {
      if (String(to).endsWith('uploads/b.webp')) return Promise.reject(new Error('disk is full'));
      return rename(from, to);
    });
    expect(await restore(name)).toMatchObject({ status: 'failed' });
    expect([found('newcard'), dataFiles()]).toEqual([1, ['uploads/new.webp']]);
    failing.mockRestore();

    const file = path.join(backups, name, 'matryo.db');
    const bytes = fs.readFileSync(file);
    fs.writeFileSync(file, bytes.fill(7, 4096));
    expect(await restore(name, true)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('cannot be read'),
    });
    expect([found('newcard'), dataFiles()]).toEqual([1, ['uploads/new.webp']]);
    expect(fs.readdirSync(backups)).toEqual([name]);
    expect(getSessionUser(db, session)).not.toBeNull();
  });

  it('changes nothing if it fails while the data is replaced', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    write('data/uploads/a.webp');
    add(me, 'Oldcard');
    const name = await save();
    const copy = new DatabaseSync(path.join(backups, name, 'matryo.db'));
    copy.exec(`PRAGMA foreign_keys = OFF;
      UPDATE entries SET column_id = 'gone' WHERE column_id IS NOT NULL;`);
    copy.close();
    fs.rmSync(path.join(data, 'uploads/a.webp'));
    add(me, 'Newcard');
    expect(await restore(name)).toMatchObject({ status: 'failed' });
    expect([found('newcard'), dataFiles()]).toEqual([1, []]);
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    add(me, 'Aftercard');
    expect(found('aftercard')).toBe(1);
  });

  it('refuses backups without files and from newer versions', async () => {
    const name = await save();
    write(`data/backups/pre-import-${STAMP}.db`);
    const copy = new DatabaseSync(path.join(backups, name, 'matryo.db'));
    copy.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1}`);
    copy.close();
    await expect(restore(name)).rejects.toMatchObject({ status: 409 });
    await expect(restore(`pre-import-${STAMP}.db`)).rejects.toMatchObject({ status: 409 });
    await expect(restore('matryo-backup-gone')).rejects.toMatchObject({ status: 404 });
  });

  it('cannot run together with a reset or another task', async () => {
    write('data/uploads/a.webp');
    const name = await save();
    const errors: unknown[] = [];
    const nothing = { saveBackup: false, deleteUsers: false, deleteTokens: false };
    duringCopy(async () => {
      const admin = getSessionUser(db, session)!.user;
      for (const start of [
        () => resetInstance(db, admin, { ...nothing, deleteBackups: true }),
        async () => startBackup(),
        () => deleteBackup(db, name),
        () => startRestore(db, { id: me.id, sessionHash: 'x' }, name, { saveBackup: false }),
      ]) {
        await start().catch((err) => errors.push(err.status));
      }
    });
    expect(await restore(name)).toMatchObject({ status: 'done' });
    expect(errors).toEqual([409, 409, 409, 409]);
  });

  it('makes a backup in another process fail instead of mixing old and new data', async () => {
    write('data/uploads/a.webp');
    const name = await save();
    const options = {
      dbPath: path.join(data, 'matryo.db'),
      outRoot: path.join(root, 'script'),
      prefix: 'matryo-backup-',
    };
    duringCopy(() => restore(name));
    await expect(createBackup(options)).rejects.toThrow('was reset or restored');
  });

  it('leaves nothing behind after it was interrupted', async () => {
    write(`data/matryo-restore-${STAMP}/matryo.db`);
    write('data/matryo-restore-notes/file');
    await removeRestoreLeftovers();
    expect(dataFiles()).toEqual(['matryo-restore-notes/file']);
  });
});

describe('the endpoints', () => {
  const PASSWORD = 'a-long-password';
  let admin: SessionUser;

  beforeEach(async () => {
    db.close();
    fs.rmSync(data, { recursive: true });
    db = openDatabase(path.join(data, 'matryo.db'));
    admin = await createFirstUser(db, 'admin', PASSWORD);
    me = actorOf(db, admin.id);
    session = createSession(db, admin.id);
  });
  afterEach(() => clearFailedLogins(`account:${admin.id}`));

  const send = async (
    handler: (event: never) => unknown,
    user: SessionUser | null,
    { name = '', body = {}, isToken = false } = {},
  ) => {
    const res = (await handler({
      params: { name },
      locals: { user, sessionTokenHash: isToken ? null : hashToken(session), tokenScope: null },
      request: new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) }),
    } as never)) as Response;
    return { status: res.status, body: await res.json() };
  };

  it('are only for the first admin with a session', async () => {
    const name = await save();
    const second = addUser(db, 'second', 'admin');
    const other = getSessionUser(db, createSession(db, second.id))!.user;
    const input = { name, body: { currentPassword: PASSWORD } };
    for (const handler of [GET, POST, DELETE, RESTORE]) {
      expect((await send(handler, null, input)).status).toBe(401);
      expect((await send(handler, other, input)).status).toBe(403);
      expect((await send(handler, admin, { ...input, isToken: true })).status).toBe(403);
    }
    expect(fs.readdirSync(backups)).toEqual([name]);
  });

  it('restore only with the right password, and save a backup unless told otherwise', async () => {
    add(admin, 'Oldcard');
    expect(await send(POST, admin)).toMatchObject({ status: 202, body: { status: 'running' } });
    const name = (await finished()).backup!;
    add(admin, 'Newcard');
    expect((await send(RESTORE, admin, { name })).status).toBe(400);
    const wrong = { name, body: { currentPassword: 'wrong' } };
    expect((await send(RESTORE, admin, wrong)).status).toBe(403);
    expect(found('newcard')).toBe(1);

    const right = { name, body: { currentPassword: PASSWORD } };
    expect((await send(RESTORE, admin, right)).status).toBe(202);
    expect((await finished()).backup).toMatch(/^matryo-before-restore-/);
    expect([found('oldcard'), found('newcard')]).toEqual([1, 0]);
    expect((await send(GET, admin)).body.backups).toHaveLength(2);
    expect((await send(DELETE, admin, { name })).status).toBe(200);
    expect((await send(GET, admin)).body.backups).toHaveLength(1);
  });
});
