import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

// Used by scripts/backup.mjs and by the server, for scheduled backups and before a reset.

/** Copies everything in a single step, so changes by the server cannot make it start over. */
const ALL_PAGES = 0x7fffffff;

/** @typedef {{ dbPath: string, outRoot: string, prefix: string, now?: Date }} BackupOptions */

/** @param {string} file */
const isMissing = (file) =>
  fs.access(file).then(
    () => false,
    () => true,
  );

/**
 * Copies files one after the other, which leaves the server time for requests.
 *
 * @param {string} from
 * @param {string} to
 */
async function copyFolder(from, to) {
  await fs.mkdir(to, { recursive: true });
  for (const item of await fs.readdir(from, { withFileTypes: true })) {
    const source = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (item.isDirectory()) {
      await copyFolder(source, target);
    } else if (item.isFile()) {
      try {
        await fs.copyFile(source, target);
      } catch (err) {
        // The server may move or delete unused images in the meantime.
        if (!(await isMissing(source))) throw err;
      }
    }
  }
}

/**
 * Copies files that are missing in `to` or have changed since they were copied.
 *
 * @param {string} from
 * @param {string} to
 */
function copyChangesSync(from, to) {
  mkdirSync(to, { recursive: true });
  for (const item of readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (item.isDirectory()) {
      copyChangesSync(source, target);
    } else if (item.isFile()) {
      const current = statSync(source, { throwIfNoEntry: false });
      const copy = statSync(target, { throwIfNoEntry: false });
      if (!current) continue;
      if (copy?.size === current.size && copy.mtimeMs >= current.mtimeMs) continue;
      try {
        copyFileSync(source, target);
      } catch (err) {
        // Requests that are still running can remove files even now
        if (existsSync(source)) throw err;
      }
    }
  }
}

/**
 * Creates the folder of a backup. It gets its name at the very end, so an incomplete backup never
 * looks like one.
 *
 * @param {BackupOptions} options
 */
async function createFolder({ dbPath, outRoot, prefix, now = new Date() }) {
  const uploads = path.join(path.dirname(dbPath), 'uploads');
  const inUploads = path.relative(uploads, outRoot);
  if (!inUploads.startsWith('..') && !path.isAbsolute(inUploads)) {
    throw new Error(`Backups cannot be stored inside ${uploads}`);
  }

  const target = path.join(outRoot, `${prefix}${now.toISOString().replace(/[:.]/g, '-')}`);
  const partial = `${target}.partial`;
  await fs.mkdir(partial, { recursive: true });
  return { uploads, target, partial };
}

/**
 * Saves a consistent copy of the database and `uploads/` in a new folder, while the server may be
 * running.
 *
 * @param {BackupOptions} options
 * @returns {Promise<string>} The path of the backup.
 */
export async function createBackup(options) {
  const { uploads, target, partial } = await createFolder(options);
  try {
    const db = new DatabaseSync(options.dbPath, { readOnly: true });
    try {
      await backup(db, path.join(partial, 'matryo.db'), { rate: ALL_PAGES });
    } finally {
      db.close();
    }
    if (!(await isMissing(uploads))) await copyFolder(uploads, path.join(partial, 'uploads'));
    await fs.rename(partial, target);
  } catch (err) {
    await fs.rm(partial, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  return target;
}

/**
 * Prepares a backup for deleting everything right after it. This copies the files, which can take
 * long. `finish` then adds the database and the files that have changed since. It does not pause, so
 * nothing can change between the backup and what the caller does next in the same step.
 *
 * @param {BackupOptions} options
 * @returns {Promise<{ finish: () => string }>} `finish` returns the path of the backup.
 */
export async function prepareBackup(options) {
  const { uploads, target, partial } = await createFolder(options);
  const copies = path.join(partial, 'uploads');
  try {
    if (!(await isMissing(uploads))) await copyFolder(uploads, copies);
  } catch (err) {
    await fs.rm(partial, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  const finish = () => {
    try {
      const copy = path.join(partial, 'matryo.db');
      const db = new DatabaseSync(options.dbPath, { readOnly: true });
      try {
        db.prepare('VACUUM INTO ?').run(copy);
      } finally {
        db.close();
      }
      // SQLite does not wait for the disk here, but the original is about to be deleted
      const file = openSync(copy, 'r+');
      try {
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      if (existsSync(uploads)) copyChangesSync(uploads, copies);
      renameSync(partial, target);
    } catch (err) {
      try {
        rmSync(partial, { recursive: true, force: true });
      } catch {
        // The first error says more
      }
      throw err;
    }
    return target;
  };
  return { finish };
}
