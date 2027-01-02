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
  const folders = new Set([
    getBackupDir(),
    path.join(dataDir, 'backups'),
    // Copies from before an import are next to the file itself, which can be somewhere else
    path.join(path.dirname(db.location() ?? dbPath), 'backups'),
  ]);
  const backups = [
    ...[...folders].flatMap((dir) =>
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
  if (backup.isPartial) return 'partial';
  if (backup.kind === 'before-import' || backup.kind === 'before-update') return 'database-only';
  const version = await readSchemaVersion(path.join(backup.path, 'matryo.db'));
  if (!version) return 'damaged';
  return version > LATEST_SCHEMA_VERSION ? 'newer' : 'complete';
}

async function sizeOf(file: string): Promise<number> {
  const stat = await fs.promises.stat(file);
  if (!stat.isDirectory()) return stat.size;
  let size = 0;
  for (const name of await fs.promises.readdir(file)) size += await sizeOf(path.join(file, name));
  return size;
}

/** Backups do not change, and adding up many files takes a while. */
const sizes = new Map<string, number>();

async function describe(backup: FoundBackup): Promise<BackupInfo> {
  const time = STAMP_RE.exec(backup.stamp);
  const state = await stateOf(backup);
  let size = sizes.get(backup.path) ?? null;
  if (size === null && !backup.isPartial) {
    size = await sizeOf(backup.path).catch(() => null);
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
  const { backups, isComplete } = findBackups(db);
  // The page shows a task that is running on its own
  const since = task?.status === 'running' ? task.startedAt : null;
  const shown = [];
  for (const backup of backups.toSorted((a, b) => b.stamp.localeCompare(a.stamp))) {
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
    task: task && { ...task },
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

function requireNoTask(): void {
  if (task?.status === 'running' || shouldJobsStop()) {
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
  const backup = await requireBackup(db, name);
  try {
    await fs.promises.rm(backup.path, { recursive: true, force: true });
  } catch (err) {
    console.error(`[matryo] Could not delete ${backup.path}:`, err);
    throw new DomainError(500, m.the_backup_could_not_be_deleted());
  } finally {
    sizes.delete(backup.path);
  }
  console.log(`[matryo] The first admin has deleted the backup ${backup.path}`);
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
