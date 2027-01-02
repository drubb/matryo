import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createBackup } from '../../../scripts/create-backup.mjs';
import { startJob } from './jobs.js';

const PREFIX = 'matryo-scheduled-';
/** Matches nothing but backups made here, since everything it matches may be deleted. */
const NAME_RE =
  /^matryo-scheduled-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(\.partial)?$/;

const HOUR_MS = 60 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 1000;
const DEFAULT_KEEP = 7;

export interface BackupSchedule {
  dbPath: string;
  dir: string;
  intervalMs: number;
  keep: number;
}

/**
 * The path from the settings. Unlike `db.location()`, it does not follow symbolic links, and
 * `uploads/` is next to this one.
 */
export function getDatabasePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.DATABASE_PATH?.trim() || './data/matryo.db');
}

export function getBackupDir(env: NodeJS.ProcessEnv = process.env): string {
  const dataDir = path.dirname(getDatabasePath(env));
  return path.resolve(env.BACKUP_DIR?.trim() || path.join(dataDir, 'backups'));
}

/** Reads the settings, or returns null if there are no scheduled backups. Throws if one is wrong. */
export function readBackupSchedule(env: NodeJS.ProcessEnv = process.env): BackupSchedule | null {
  const wholeNumber = (name: string, fallback: number, min: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min) {
      throw new Error(`${name} must be a whole number of at least ${min}, not "${raw}"`);
    }
    return value;
  };

  const hours = wholeNumber('BACKUP_INTERVAL_HOURS', 0, 0);
  if (hours === 0) return null;
  return {
    dbPath: getDatabasePath(env),
    dir: getBackupDir(env),
    intervalMs: hours * HOUR_MS,
    keep: wholeNumber('BACKUP_KEEP', DEFAULT_KEEP, 1),
  };
}

/** Lists scheduled backups, oldest first, and what is left of ones that were interrupted. */
async function listBackups(
  dir: string,
): Promise<{ complete: Array<{ name: string; time: number }>; partial: string[] }> {
  const items = await fs.readdir(dir, { withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const complete: Array<{ name: string; time: number }> = [];
  const partial: string[] = [];
  for (const item of items) {
    const match = item.isDirectory() ? NAME_RE.exec(item.name) : null;
    if (!match) continue;
    const [, day, hours, minutes, seconds, ms, isPartial] = match;
    if (isPartial) partial.push(item.name);
    else {
      const time = Date.parse(`${day}T${hours}:${minutes}:${seconds}.${ms}Z`);
      complete.push({ name: item.name, time });
    }
  }
  return { complete: complete.toSorted((a, b) => a.time - b.time), partial };
}

/**
 * Creates a backup if the last one is old enough, and then deletes the oldest ones beyond the limit.
 * The names of the folders tell when that was, so restarts make no difference. Returns the path of
 * the new backup, or null if none was due.
 */
export async function runDueBackup(
  { dbPath, dir, intervalMs, keep }: BackupSchedule,
  now = Date.now(),
): Promise<string | null> {
  // A new instance has no database before the first request.
  if (!existsSync(dbPath)) return null;

  const { complete, partial } = await listBackups(dir);
  // Backups from the future come from a wrong clock and must not hold up new ones.
  const last = complete.findLast((b) => b.time <= now);
  if (last && now - last.time < intervalMs) return null;

  const remove = (name: string) => fs.rm(path.join(dir, name), { recursive: true, force: true });
  for (const name of partial) await remove(name);

  const target = await createBackup({ dbPath, outRoot: dir, prefix: PREFIX, now: new Date(now) });
  console.log(`[matryo] Saved a backup to ${target}`);

  for (const { name } of complete.slice(0, Math.max(0, complete.length - (keep - 1)))) {
    try {
      await remove(name);
    } catch (err) {
      console.error(`[matryo] Could not delete the old backup ${name}:`, err);
    }
  }
  return target;
}

let running: Promise<unknown> = Promise.resolve();
let isPaused = false;

/** Waits for a scheduled backup that is running, and starts no other one until the task is done. */
export async function withoutScheduledBackups<T>(task: () => Promise<T>): Promise<T> {
  isPaused = true;
  try {
    // The backup reports its errors itself
    await running.catch(() => {});
    return await task();
  } finally {
    isPaused = false;
  }
}

/** Checks whether a backup is due. After a failure, it waits an hour before trying again. */
export function createBackupTask(
  schedule: BackupSchedule,
  clock: () => number = Date.now,
): () => Promise<void> {
  let notBefore = -Infinity;
  return async () => {
    const now = clock();
    if (isPaused || now < notBefore) return;
    try {
      running = runDueBackup(schedule, now);
      await running;
    } catch (err) {
      notBefore = now + HOUR_MS;
      console.error('[matryo] Scheduled backup failed, trying again in an hour:', err);
    }
  };
}

export function scheduleBackups(): void {
  let schedule: BackupSchedule | null;
  try {
    schedule = readBackupSchedule();
  } catch (err) {
    console.error(
      `[matryo] Scheduled backups are OFF: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }
  if (!schedule) return;
  const { intervalMs, dir, keep } = schedule;
  console.log(
    `[matryo] Scheduled backups: every ${intervalMs / HOUR_MS} h to ${dir}, keeping ${keep}`,
  );
  startJob('Scheduled backup', CHECK_EVERY_MS, createBackupTask(schedule));
}
