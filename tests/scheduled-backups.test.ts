import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackup } from '../scripts/create-backup.mjs';
import {
  createBackupTask,
  readBackupSchedule,
  runDueBackup,
  type BackupSchedule,
} from '../src/lib/server/scheduled-backups.js';
import { openTestDb } from './helpers.js';

const HOUR = 60 * 60 * 1000;
const START = Date.parse('2026-01-01T00:00:00.000Z');

let root: string;
let db: DatabaseSync;
let schedule: BackupSchedule;

/** Names of the folders and files in the backup folder. */
const saved = () => (fs.existsSync(schedule.dir) ? fs.readdirSync(schedule.dir).toSorted() : []);
const nameAt = (time: number) =>
  `matryo-scheduled-${new Date(time).toISOString().replace(/[:.]/g, '-')}`;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-backups-'));
  const dbPath = path.join(root, 'matryo.db');
  db = openTestDb(dbPath).db;
  fs.mkdirSync(path.join(root, 'uploads', 'trash'), { recursive: true });
  fs.writeFileSync(path.join(root, 'uploads', 'a.png'), 'image');
  fs.writeFileSync(path.join(root, 'uploads', 'trash', 'b.png'), 'old image');
  schedule = { dbPath, dir: path.join(root, 'backups'), intervalMs: 24 * HOUR, keep: 3 };
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('settings for scheduled backups', () => {
  it('leaves them off until an interval is set', () => {
    expect(readBackupSchedule({})).toBeNull();
    expect(readBackupSchedule({ BACKUP_INTERVAL_HOURS: ' ' })).toBeNull();
    expect(readBackupSchedule({ BACKUP_INTERVAL_HOURS: '0', BACKUP_KEEP: '3' })).toBeNull();
  });

  it('stores backups next to the database by default', () => {
    expect(
      readBackupSchedule({ BACKUP_INTERVAL_HOURS: '24', DATABASE_PATH: '/srv/data/matryo.db' }),
    ).toEqual({
      dbPath: '/srv/data/matryo.db',
      dir: '/srv/data/backups',
      intervalMs: 24 * HOUR,
      keep: 7,
    });
    expect(
      readBackupSchedule({
        BACKUP_INTERVAL_HOURS: '6',
        BACKUP_DIR: '/mnt/backups',
        BACKUP_KEEP: '2',
      }),
    ).toMatchObject({ dir: '/mnt/backups', intervalMs: 6 * HOUR, keep: 2 });
  });

  it('refuses values it does not understand', () => {
    for (const value of ['daily', '-1', '1.5', '1e3', '24h']) {
      expect(() => readBackupSchedule({ BACKUP_INTERVAL_HOURS: value })).toThrow(
        'BACKUP_INTERVAL_HOURS',
      );
    }
    expect(() => readBackupSchedule({ BACKUP_INTERVAL_HOURS: '24', BACKUP_KEEP: '0' })).toThrow(
      'BACKUP_KEEP',
    );
  });
});

describe('scheduled backups', () => {
  it('contain the database and all uploads', async () => {
    // Still in the -wal file, which a plain copy of the database would miss
    db.exec("INSERT INTO app_meta (key, value) VALUES ('test', 'recent')");
    const target = (await runDueBackup(schedule, START))!;
    expect(path.basename(target)).toBe(nameAt(START));
    expect(fs.readFileSync(path.join(target, 'uploads', 'a.png'), 'utf8')).toBe('image');
    expect(fs.existsSync(path.join(target, 'uploads', 'trash', 'b.png'))).toBe(true);
    const copy = new DatabaseSync(path.join(target, 'matryo.db'));
    expect(copy.prepare("SELECT value FROM app_meta WHERE key = 'test'").get()).toEqual({
      value: 'recent',
    });
    expect(copy.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    copy.close();
  });

  it('are created when the last one is old enough, no matter how often the server starts', async () => {
    await runDueBackup(schedule, START);
    expect(await runDueBackup(schedule, START + 1000)).toBeNull();
    expect(await runDueBackup(schedule, START + 24 * HOUR - 1)).toBeNull();
    expect(saved()).toEqual([nameAt(START)]);
    // The server was off when the next one was due
    expect(await runDueBackup(schedule, START + 60 * HOUR)).not.toBeNull();
    expect(saved()).toEqual([nameAt(START), nameAt(START + 60 * HOUR)]);
  });

  it('wait until there is a database', async () => {
    const empty = { ...schedule, dbPath: path.join(root, 'none', 'matryo.db') };
    expect(await runDueBackup(empty, START)).toBeNull();
    expect(saved()).toEqual([]);
  });

  it('replace the oldest ones, but never touch anything else', async () => {
    fs.mkdirSync(schedule.dir);
    const others = [
      'matryo-backup-2020-01-01T00-00-00-000Z',
      'matryo-scheduled-2020-01-01T00-00-00-000Z-copy',
      'matryo-scheduled-notes',
      'my-folder',
    ];
    for (const name of others) fs.mkdirSync(path.join(schedule.dir, name));
    const files = [
      'matryo.db.bak-v6-2020-01-01T00-00-00-000Z',
      'pre-import-2020-01-01T00-00-00-000Z.db',
      // A file with the name of a scheduled backup is not one
      'matryo-scheduled-2020-01-01T00-00-00-000Z',
    ];
    for (const name of files) fs.writeFileSync(path.join(schedule.dir, name), 'keep');

    for (let day = 0; day < 5; day++) await runDueBackup(schedule, START + day * 24 * HOUR);
    expect(saved()).toEqual(
      [...others, ...files, ...[2, 3, 4].map((d) => nameAt(START + d * 24 * HOUR))].toSorted(),
    );
  });

  it('go on after the clock was wrong, and keep the newest backup', async () => {
    const future = START + 1000 * HOUR;
    await runDueBackup(schedule, future);
    const once = { ...schedule, keep: 1 };
    expect(await runDueBackup(once, START)).not.toBeNull();
    expect(saved()).toEqual([nameAt(START)]);
    expect(await runDueBackup(once, START + 1000)).toBeNull();
  });

  it('do not count and delete nothing when they fail', async () => {
    for (let day = 0; day < 3; day++) await runDueBackup(schedule, START + day * 24 * HOUR);
    const before = saved();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const copyFile = vi
      .spyOn(fs.promises, 'copyFile')
      .mockRejectedValue(new Error('no space left on device'));

    let now = START + 72 * HOUR;
    const task = createBackupTask(schedule, () => now);
    await task();
    expect(saved()).toEqual(before);
    expect(log).toHaveBeenCalledTimes(1);

    copyFile.mockRestore();
    now += HOUR - 1;
    await task();
    expect(saved()).toEqual(before);
    now += 1;
    await task();
    expect(saved()).toEqual([...before.slice(1), nameAt(now)]);
  });

  it('remove what an interrupted one left behind', async () => {
    const partial = path.join(schedule.dir, `${nameAt(START)}.partial`);
    fs.mkdirSync(partial, { recursive: true });
    fs.writeFileSync(path.join(partial, 'matryo.db'), 'half');
    expect(await runDueBackup(schedule, START + HOUR)).not.toBeNull();
    expect(saved()).toEqual([nameAt(START + HOUR)]);
  });
});

describe('creating a backup', () => {
  it('goes on when the server removes an image in the meantime', async () => {
    const original = fs.promises.copyFile;
    vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (source, target) => {
      if (String(source).endsWith('a.png')) fs.rmSync(String(source));
      return original(source, target);
    });
    const target = await createBackup({
      dbPath: schedule.dbPath,
      outRoot: schedule.dir,
      prefix: 'matryo-backup-',
    });
    expect(fs.existsSync(path.join(target, 'uploads', 'a.png'))).toBe(false);
    expect(fs.existsSync(path.join(target, 'uploads', 'trash', 'b.png'))).toBe(true);
  });

  it('does not copy backups into themselves', async () => {
    for (const outRoot of ['uploads', 'uploads/backups']) {
      await expect(
        createBackup({ dbPath: schedule.dbPath, outRoot: path.join(root, outRoot), prefix: 'x-' }),
      ).rejects.toThrow('cannot be stored inside');
    }
  });
});
