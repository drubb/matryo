import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { LAST_RESET_KEY } from '../../../scripts/create-backup.mjs';
import type { BackupTask } from '#lib/types.js';
import { prepareSafetyBackup, requireBackup, startTask } from './backups.js';
import { listDataFiles, listFilesIn, removeDataFiles, removeFile } from './data-files.js';
import { compactDatabase, emptyTables, listTables, openDatabase, withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { closeStreams, notifyEveryone, notifyPublicBoards } from './events.js';
import { withoutJobs } from './jobs.js';
import { getDatabasePath } from './scheduled-backups.js';
import { getUploadsDir } from './uploads.js';

/**
 * Replaces the data of all accounts with that of a backup while the server is running. The database
 * file and its connection stay, as in a reset, since running jobs hold on to them. Everything that
 * can fail happens before the data is replaced, which is a single transaction.
 */

/** A copy of the database from the backup, which is brought to the current version first. */
const WORK_FOLDER_RE = /^matryo-restore-[\dTZ-]+$/;

/** Removes what is left of a restore that was interrupted. */
export async function removeRestoreLeftovers(): Promise<void> {
  const dataDir = path.dirname(getDatabasePath());
  const names = await fs.promises.readdir(dataDir).catch(() => []);
  for (const name of names) {
    if (WORK_FOLDER_RE.test(name)) await removeFile(path.join(dataDir, name));
  }
}

/**
 * Copies the database, checks it, and updates it. Returns the path of the copy.
 *
 * The backup must have the account of the first admin. Ones from before schema version 21 do not say
 * who that was, so the update can only guess, and another account could get the password and session.
 */
async function prepareDatabase(
  backup: string,
  workDir: string,
  admin: { id: number; createdAt: string },
): Promise<string> {
  const file = path.join(workDir, 'matryo.db');
  await fs.promises.copyFile(path.join(backup, 'matryo.db'), file);
  // Only there if someone has opened the backup
  const log = path.join(backup, 'matryo.db-wal');
  if (fs.existsSync(log)) await fs.promises.copyFile(log, `${file}-wal`);
  let hasAdmin: boolean;
  try {
    const db = openDatabase(file);
    try {
      const check = db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string };
      if (check.quick_check !== 'ok') throw new Error(check.quick_check);
      // The name can change, and another installation can have the same ID
      const account = db.prepare('SELECT 1 FROM users WHERE id = ? AND created_at = ?');
      hasAdmin = account.get(admin.id, admin.createdAt) !== undefined;
    } finally {
      db.close();
    }
  } catch (err) {
    console.error(`[matryo] Could not restore ${backup}:`, err);
    throw new DomainError(409, m.the_backup_is_damaged_so_nothing_was_changed());
  }
  if (!hasAdmin) throw new DomainError(409, m.your_account_is_not_in_this_backup());
  return file;
}

/** Copies a file so that there is a complete one at any time. Returns what identifies the copy. */
async function copyFile(from: string, to: string): Promise<number> {
  const tmp = `${to}.part`;
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  try {
    await fs.promises.copyFile(from, tmp);
    const { ino } = await fs.promises.stat(tmp);
    await fs.promises.rename(tmp, to);
    return ino;
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** Replaces the content of all tables. Both databases have the same version of the schema. */
function replaceData(db: DatabaseSync, file: string, finish: () => void): void {
  const list = (sql: string, ...params: string[]) =>
    db.prepare(sql).all(...params) as Array<{ name: string; sql: string }>;
  db.prepare('ATTACH ? AS backup').run(file);
  // Tables are filled one after the other. The references are checked at the end.
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    withTransaction(db, () => {
      // The search index is copied as it is, so nothing may change it on the way
      const triggers = list(`SELECT name, sql FROM main.sqlite_master WHERE type = 'trigger'`);
      for (const { name } of triggers) db.exec(`DROP TRIGGER main."${name}"`);
      emptyTables(db);
      const known = new Set(listTables(db).map(({ name }) => name));
      for (const { name, type } of listTables(db, 'backup')) {
        if (!known.has(name)) continue;
        const names = list('SELECT name FROM pragma_table_info(?, ?)', name, 'backup');
        const columns = [
          ...(type === 'virtual' ? ['rowid'] : []),
          ...names.map((column) => `"${column.name}"`),
        ].join(', ');
        db.exec(`INSERT INTO main."${name}" (${columns}) SELECT ${columns} FROM backup."${name}"`);
      }
      // IDs of accounts that are gone now must not be used again
      db.exec(`
        UPDATE main.sqlite_sequence SET seq = MAX(seq, COALESCE(
          (SELECT b.seq FROM backup.sqlite_sequence b WHERE b.name = main.sqlite_sequence.name), 0));`);
      for (const { sql } of triggers) db.exec(sql);
      finish();
      const broken = db.prepare('PRAGMA main.foreign_key_check').get();
      if (broken) throw new Error(`The backup has a broken reference: ${JSON.stringify(broken)}`);
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
    try {
      db.exec('DETACH backup;');
    } catch (err) {
      // The data may be replaced already, so this must not look like a failure
      console.error('[matryo] Could not close the copy of the backup:', err);
    }
  }
}

/**
 * Nobody stays signed in, since accounts can be different ones now. The first admin keeps this
 * session and the current password, because an old one could lock them out. Old links to reset a
 * password would work again, even used ones.
 */
function replaceAccess(db: DatabaseSync, adminId: number, sessionHash: string): () => void {
  const { password_hash } = db
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .get(adminId) as { password_hash: string };
  const session = db
    .prepare('SELECT expires_at FROM sessions WHERE token_hash = ? AND user_id = ?')
    .get(sessionHash, adminId) as { expires_at: string } | undefined;
  return () => {
    db.exec('DELETE FROM push_devices; DELETE FROM sessions; DELETE FROM account_links;');
    db.prepare('UPDATE users SET is_first_admin = (id = ?)').run(adminId);
    db.prepare(
      `UPDATE users SET password_hash = ?, role = 'admin', disabled_at = NULL WHERE id = ?`,
    ).run(password_hash, adminId);
    if (session) {
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
        sessionHash,
        adminId,
        session.expires_at,
      );
    }
    // Tells a backup in another process that it is missing files
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    ).run(LAST_RESET_KEY, crypto.randomUUID());
    notifyEveryone(db);
    notifyPublicBoards();
  };
}

/** Starts to restore a backup. The page asks for the state of the task. */
export async function startRestore(
  db: DatabaseSync,
  admin: { id: number; sessionHash: string },
  name: string,
  options: { saveBackup: boolean },
): Promise<BackupTask> {
  const { path: backup, info } = await requireBackup(db, name);
  if (info.state !== 'complete') {
    throw new DomainError(409, m.this_backup_cannot_be_restored());
  }
  return startTask('restore', m.the_restore_failed_so_nothing_was_changed, (task) =>
    withoutJobs(() => restore(db, admin, backup, options, task)),
  );
}

async function restore(
  db: DatabaseSync,
  admin: { id: number; sessionHash: string },
  backup: string,
  options: { saveBackup: boolean },
  task: BackupTask,
): Promise<void> {
  const uploadsDir = getUploadsDir();
  const source = path.join(backup, 'uploads');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const workDir = path.join(path.dirname(getDatabasePath()), `matryo-restore-${stamp}`);
  const added = new Map<string, number>();
  // Someone can take the same file out of the trash in the meantime, which is not ours then
  const addedFiles = () =>
    new Set(
      [...added]
        .filter(([file, ino]) => fs.statSync(file, { throwIfNoEntry: false })?.ino === ino)
        .map(([file]) => file),
    );
  let safety: Awaited<ReturnType<typeof prepareSafetyBackup>> | null = null;
  let names: string[];
  let oldFiles: string[];
  try {
    await removeRestoreLeftovers();
    await fs.promises.mkdir(workDir, { recursive: true });
    const { createdAt } = db
      .prepare('SELECT created_at AS createdAt FROM users WHERE id = ?')
      .get(admin.id) as { createdAt: string };
    const file = await prepareDatabase(backup, workDir, { id: admin.id, createdAt });
    if (options.saveBackup) safety = await prepareSafetyBackup(db, 'restore');
    // Files that are missing now do not disturb anyone, and there is less to do afterwards
    names = listFilesIn(source).map((item) => path.relative(source, item));
    for (const name of names) {
      const target = path.join(uploadsDir, name);
      if (fs.existsSync(target)) continue;
      added.set(target, await copyFile(path.join(source, name), target));
    }

    // No `await` from here until the data is replaced, or changes in between would be lost
    task.backup = safety?.finish(addedFiles()) ?? null;
    safety = null;
    oldFiles = listDataFiles();
    replaceData(db, file, replaceAccess(db, admin.id, admin.sessionHash));
  } catch (err) {
    await safety?.discard();
    for (const file of addedFiles()) await removeFile(file);
    await removeFile(workDir);
    throw err;
  }

  // Open pages connect again, and find out that they have missed something or are signed out
  closeStreams();
  console.log(`[matryo] The first admin has restored the backup ${backup}`);

  // The data is replaced, so nothing from here on may look as if that had failed
  const attempt = async (what: string, run: () => boolean | void | Promise<boolean | void>) => {
    try {
      if ((await run()) === false) task.isComplete = false;
    } catch (err) {
      task.isComplete = false;
      console.error(`[matryo] Could not ${what}:`, err);
    }
  };
  await attempt('remove the old data from the database file', () => compactDatabase(db));
  const restored = names.map((name) => path.join(uploadsDir, name));
  for (const [i, target] of restored.entries()) {
    await attempt(`restore ${target}`, async () => {
      const from = path.join(source, names[i]);
      // Images keep their name when they are converted, so the content can be another one
      const size = fs.statSync(target, { throwIfNoEntry: false })?.size;
      if (size !== fs.statSync(from).size) await copyFile(from, target);
    });
  }
  const keep = new Set(restored);
  await attempt('remove old files', () =>
    removeDataFiles(
      oldFiles.filter((file) => !keep.has(file)),
      restored,
    ),
  );
  await attempt('remove the copy of the backup', () => removeFile(workDir));
}
