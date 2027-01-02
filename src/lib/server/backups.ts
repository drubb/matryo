import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBackup, prepareBackup } from '../../../scripts/create-backup.mjs';
import type { BackupInfo, BackupKind, BackupOverview, BackupTask } from '#lib/types.js';
import { LATEST_SCHEMA_VERSION } from './db.js';
import { DomainError } from './errors.js';
import { runAsJob, shouldJobsStop } from './jobs.js';
import { getBackupDir, getDatabasePath, readBackupSchedule } from './scheduled-backups.js';

/**
 * The backups on this server: what there is, and creating and deleting them. Only the first admin
 * can do that. Nothing here sends the content of a backup to the browser, since admins must not see
 * the boards of others.
 */

const KINDS: Record<string, BackupKind> = {
  scheduled: 'scheduled',
  backup: 'manual',
  'before-reset': 'before-reset',
  'before-restore': 'before-restore',
};
/** Backups made by the server or by `scripts/backup.mjs`. */
const BACKUP_RE = /^matryo-(scheduled|backup|before-reset|before-restore)-([\dTZ-]+?)(\.partial)?$/;
/** Copies of only the database from before an import, and next to it from before a migration. */
const IMPORT_COPY_RE = /^pre-import-([\dTZ-]+)\.db$/;
const MIGRATION_COPY_RE = /^\.bak-v\d+-([\dTZ-]+)$/;
const STAMP_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-\d{3}Z$/;

/**
 * A backup without its final name that has changed in this time is still being saved. Another
 * process can do that, so there is no other way to know.
 */
const SAVING_MS = 10 * 60 * 1000;

interface FoundBackup {
  path: string;
  name: string;
  kind: BackupKind;
  stamp: string;
  isPartial: boolean;
}

/**
 * Lists only what Matryo has named itself, since the folders can hold other files as well. Folders
 * that cannot be read are left out, and `isComplete` is false then.
 */
export function findBackups(db: DatabaseSync): { backups: FoundBackup[]; isComplete: boolean } {
  const dbPath = getDatabasePath();
  const dataDir = path.dirname(dbPath);
  const dbName = path.basename(dbPath);
  let isComplete = true;
  const find = (
    dir: string,
    parse: (name: string) => Pick<FoundBackup, 'kind' | 'stamp' | 'isPartial'> | null,
  ): FoundBackup[] => {
    try {
      return fs.readdirSync(dir).flatMap((name) => {
        const parsed = parse(name);
        return parsed ? [{ path: path.join(dir, name), name, ...parsed }] : [];
      });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        isComplete = false;
        console.error(`[matryo] Could not look for backups in ${dir}:`, err);
      }
      return [];
    }
  };
  // Different paths can lead to the same folder, since any part of them can be a link
  const folders = new Map(
    [
      // Copies from before an import are next to the file itself, which can be somewhere else
      path.join(path.dirname(db.location() ?? dbPath), 'backups'),
      path.join(dataDir, 'backups'),
      getBackupDir(),
    ].map((dir) => [realPath(dir), dir]),
  );
  const backups = [
    ...[...folders.values()].toReversed().flatMap((dir) =>
      find(dir, (name) => {
        const copy = IMPORT_COPY_RE.exec(name);
        if (copy) return { kind: 'before-import', stamp: copy[1], isPartial: false };
        const match = BACKUP_RE.exec(name);
        return match && { kind: KINDS[match[1]], stamp: match[2], isPartial: Boolean(match[3]) };
      }),
    ),
    ...find(dataDir, (name) => {
      const match = name.startsWith(dbName) && MIGRATION_COPY_RE.exec(name.slice(dbName.length));
      return match ? { kind: 'before-update', stamp: match[1], isPartial: false } : null;
    }),
  ];
  return { backups, isComplete };
}

function realPath(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir); // It does not exist, or cannot be read
  }
}

/** Reads the version of the schema from the file, without opening it as a database. */
async function readSchemaVersion(file: string): Promise<number | null> {
  const handle = await fs.promises.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const header = Buffer.alloc(64);
    const { bytesRead } = await handle.read(header, 0, 64, 0);
    const isDatabase = bytesRead === 64 && header.toString('latin1', 0, 15) === 'SQLite format 3';
    return isDatabase ? header.readUInt32BE(60) : null;
  } finally {
    await handle.close();
  }
}

async function stateOf(backup: FoundBackup): Promise<BackupInfo['state']> {
  if (backup.isPartial) {
    // Gone means that it has just got its final name
    const changedAt = await measure(backup.path).then(
      (found) => found.changedAt,
      () => Infinity,
    );
    return Date.now() - changedAt < SAVING_MS ? 'saving' : 'partial';
  }
  if (backup.kind === 'before-import' || backup.kind === 'before-update') return 'database-only';
  const version = await readSchemaVersion(path.join(backup.path, 'matryo.db'));
  if (!version) return 'damaged';
  return version > LATEST_SCHEMA_VERSION ? 'newer' : 'complete';
}

/** Adds up the size of all files, and finds the last change of any of them. */
async function measure(file: string): Promise<{ size: number; changedAt: number }> {
  const stat = await fs.promises.stat(file);
  if (!stat.isDirectory()) return { size: stat.size, changedAt: stat.mtimeMs };
  const sum = { size: 0, changedAt: stat.mtimeMs };
  for (const name of await fs.promises.readdir(file)) {
    const { size, changedAt } = await measure(path.join(file, name));
    sum.size += size;
    sum.changedAt = Math.max(sum.changedAt, changedAt);
  }
  return sum;
}

/** Backups do not change, and adding up many files takes a while. */
const sizes = new Map<string, number>();

async function describe(backup: FoundBackup): Promise<BackupInfo> {
  const time = STAMP_RE.exec(backup.stamp);
  const state = await stateOf(backup);
  let size = sizes.get(backup.path) ?? null;
  if (size === null && !backup.isPartial) {
    size = await measure(backup.path).then(
      (found) => found.size,
      () => null,
    );
    if (size !== null) sizes.set(backup.path, size);
  }
  return {
    name: backup.name,
    kind: backup.kind,
    createdAt: time ? `${time[1]} ${time[2]}:${time[3]}:${time[4]}` : null,
    size,
    state,
  };
}

/** Everything that the page with the backups shows. */
export async function getBackupOverview(db: DatabaseSync): Promise<BackupOverview> {
  // Read before the folders, or a task could end in between and be reported without its backup
  const current = task && { ...task };
  const { backups, isComplete } = findBackups(db);
  // The page shows a task that is running on its own
  const since = current?.status === 'running' ? current.startedAt : null;
  const shown = [];
  const names = new Set<string>();
  for (const backup of backups.toSorted((a, b) => b.stamp.localeCompare(a.stamp))) {
    // A copy in another folder. `requireBackup` takes the first one as well.
    if (names.has(backup.name)) continue;
    names.add(backup.name);
    const info = await describe(backup);
    if (backup.isPartial && since && info.createdAt && info.createdAt >= since) continue;
    shown.push(info);
  }
  let schedule: BackupOverview['schedule'];
  try {
    const settings = readBackupSchedule();
    schedule = settings && { hours: settings.intervalMs / 3_600_000, keep: settings.keep };
  } catch {
    schedule = null; // The log has the details since the start of the server
  }
  return {
    backups: shown,
    isComplete,
    folder: getBackupDir(),
    schedule,
    task: current,
  };
}

/** Finds a backup by its name, which must never be used as a path itself. */
export async function requireBackup(
  db: DatabaseSync,
  name: string,
): Promise<{ path: string; info: BackupInfo }> {
  const backup = findBackups(db).backups.find((b) => b.name === name);
  if (!backup) throw new DomainError(404, m.backup_not_found());
  return { path: backup.path, info: await describe(backup) };
}

/** What is running, or else what was the last one since the start of the server. */
let task: BackupTask | null = null;
let isDeleting = false;

function requireNoTask(): void {
  if (task?.status === 'running' || isDeleting || shouldJobsStop()) {
    throw new DomainError(409, m.a_backup_or_reset_is_already_running());
  }
}

/**
 * Starts a task that can take longer than a request may. The page asks for its state. `run` can
 * change the task, and its `DomainError`s are what the page shows.
 */
export function startTask(
  kind: BackupTask['kind'],
  failure: () => string,
  run: (task: BackupTask) => Promise<void>,
): BackupTask {
  requireNoTask();
  const started: BackupTask = {
    id: crypto.randomUUID(),
    kind,
    status: 'running',
    startedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
    backup: null,
    isComplete: true,
    error: null,
  };
  task = started;
  void run(started).then(
    () => {
      started.status = 'done';
    },
    (err) => {
      started.status = 'failed';
      started.error = err instanceof DomainError ? err.message : failure();
      if (!(err instanceof DomainError)) console.error(`[matryo] Could not ${kind} a backup:`, err);
    },
  );
  return { ...started };
}

export function startBackup(): BackupTask {
  return startTask('create', m.the_backup_failed, (started) =>
    runAsJob(async () => {
      const target = await createBackup({
        dbPath: getDatabasePath(),
        outRoot: getBackupDir(),
        prefix: 'matryo-backup-',
      });
      started.backup = path.basename(target);
      console.log(`[matryo] Saved a backup to ${target}`);
    }),
  );
}

export async function deleteBackup(db: DatabaseSync, name: string): Promise<void> {
  requireNoTask();
  isDeleting = true;
  try {
    await runAsJob(async () => {
      const backup = await requireBackup(db, name);
      if (backup.info.state === 'saving') {
        throw new DomainError(409, m.this_backup_is_still_being_saved());
      }
      try {
        let target = backup.path;
        if (!target.endsWith('.partial') && fs.statSync(target).isDirectory()) {
          // If only a part of it can be deleted, the rest must not look like a complete backup
          target = `${backup.path}.partial`;
          await fs.promises.rename(backup.path, target);
        }
        await fs.promises.rm(target, { recursive: true, force: true });
      } catch (err) {
        console.error(`[matryo] Could not delete ${backup.path}:`, err);
        throw new DomainError(500, m.the_backup_could_not_be_deleted());
      } finally {
        sizes.delete(backup.path);
      }
      console.log(`[matryo] The first admin has deleted the backup ${backup.path}`);
    });
  } finally {
    isDeleting = false;
  }
}

/**
 * Prepares a backup that no later one replaces, before all data is replaced. People can go on
 * working in the meantime. `finish` completes it, right before that happens, and returns the name of
 * its folder.
 */
export async function prepareSafetyBackup(
  db: DatabaseSync,
  reason: 'reset' | 'restore',
): Promise<{ finish: (skip?: Set<string>) => string; discard: () => Promise<void> }> {
  const failed = (err: unknown) => {
    console.error(`[matryo] Could not save a backup, so the ${reason} was cancelled:`, err);
    return new DomainError(500, m.the_backup_failed_so_nothing_was_deleted());
  };
  try {
    if (!db.location()) throw new Error('The database has no file');
    const { finish, discard } = await prepareBackup({
      dbPath: getDatabasePath(),
      outRoot: getBackupDir(),
      prefix: `matryo-before-${reason}-`,
    });
    return {
      discard,
      finish: (skip) => {
        try {
          const target = finish(skip);
          console.log(`[matryo] Saved a backup to ${target}`);
          return path.basename(target);
        } catch (err) {
          throw failed(err);
        }
      },
    };
  } catch (err) {
    throw failed(err);
  }
}
