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

// Used by scripts/backup.mjs and by the server.

/** Copies everything in a single step, so changes by the server cannot make it start over. */
const ALL_PAGES = 0x7fffffff;

/** @typedef {{ dbPath: string, outRoot: string, prefix: string, now?: Date }} BackupOptions */

/** Key in `app_meta` with a new value after each reset and each restored backup. */
export const LAST_RESET_KEY = 'last_reset';

/** Folders that Matryo creates in `uploads/`. They can be links, for example to a larger disk. */
const OWN_FOLDERS = new Set(['files', 'trash']);

/** @param {import('node:fs').Dirent} item */
export const isUploadFolder = (item) =>
  item.isDirectory() || (item.isSymbolicLink() && OWN_FOLDERS.has(item.name));

const OPEN_TO_FLUSH = process.platform === 'win32' ? 'r+' : 'r';

/** Waits until a file is on the disk and not only in the memory of the system. @param {string} file */
async function flushFile(file) {
  const handle = await fs.open(file, OPEN_TO_FLUSH);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** @param {string} file */
function flushFileSync(file) {
  const handle = openSync(file, OPEN_TO_FLUSH);
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}

/** Does the same for the names in a folder. Not every system can do that. @param {string} dir */
function flushFolderSync(dir) {
  try {
    flushFileSync(dir);
  } catch {
    // The content of the files is safe already
  }
}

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
 * @param {boolean} [flush] Whether each file has to be on the disk before this is done.
 */
async function copyFolder(from, to, flush = false) {
  await fs.mkdir(to, { recursive: true });
  for (const item of await fs.readdir(from, { withFileTypes: true })) {
    const source = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (isUploadFolder(item)) {
      await copyFolder(source, target, flush);
    } else if (item.isFile()) {
      try {
        await fs.copyFile(source, target);
        if (flush) await flushFile(target);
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
 * @param {Set<string>} skip Files in `from` that do not belong into the copy.
 */
function copyChangesSync(from, to, skip) {
  mkdirSync(to, { recursive: true });
  for (const item of readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (isUploadFolder(item)) {
      copyChangesSync(source, target, skip);
    } else if (item.isFile() && !skip.has(source)) {
      const current = statSync(source, { throwIfNoEntry: false });
      const copy = statSync(target, { throwIfNoEntry: false });
      if (!current) continue;
      if (copy?.size === current.size && copy.mtimeMs >= current.mtimeMs) continue;
      try {
        copyFileSync(source, target);
        flushFileSync(target);
      } catch (err) {
        // Requests that are still running can remove files even now
        if (existsSync(source)) throw err;
      }
    }
  }
  flushFolderSync(to);
}

/** @param {DatabaseSync} db */
function readLastReset(db) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'app_meta'").get();
  if (!hasTable) return undefined;
  return db.prepare('SELECT value FROM app_meta WHERE key = ?').get(LAST_RESET_KEY)?.value;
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
      const lastReset = readLastReset(db);
      await backup(db, path.join(partial, 'matryo.db'), { rate: ALL_PAGES });
      if (!(await isMissing(uploads))) await copyFolder(uploads, path.join(partial, 'uploads'));
      // Files of this copy of the database may have been deleted before it was their turn
      if (readLastReset(db) !== lastReset) {
        throw new Error(
          'Matryo was reset or restored while this backup was being saved, so it was discarded',
        );
      }
    } finally {
      db.close();
    }
    // Copying files creates a deleted folder again, which must not look like a complete backup
    if (await isMissing(path.join(partial, 'matryo.db'))) {
      throw new Error('The backup was deleted while it was being saved');
    }
    await fs.rename(partial, target);
  } catch (err) {
    await fs.rm(partial, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
  return target;
}

/**
 * Prepares a backup for replacing everything right after it. This copies the files, which can take
 * long. `finish` then adds the database and the files that have changed since. It does not pause, so
 * nothing can change between the backup and what the caller does next in the same step.
 *
 * @param {BackupOptions} options
 * @returns {Promise<{ finish: (skip?: Set<string>) => string, discard: () => Promise<void> }>}
 *   `finish` returns the path of the backup. It leaves out the files in `skip`.
 */
export async function prepareBackup(options) {
  const { uploads, target, partial } = await createFolder(options);
  const copies = path.join(partial, 'uploads');
  const discard = () => fs.rm(partial, { recursive: true, force: true }).catch(() => {});
  try {
    if (!(await isMissing(uploads))) await copyFolder(uploads, copies, true);
  } catch (err) {
    await discard();
    throw err;
  }

  const finish = (skip = new Set()) => {
    try {
      const copy = path.join(partial, 'matryo.db');
      const db = new DatabaseSync(options.dbPath, { readOnly: true });
      try {
        db.prepare('VACUUM INTO ?').run(copy);
      } finally {
        db.close();
      }
      // The originals are about to be deleted, so a power failure must not damage the copies.
      // SQLite does not wait for the disk here.
      flushFileSync(copy);
      if (existsSync(uploads)) copyChangesSync(uploads, copies, skip);
      flushFolderSync(partial);
      renameSync(partial, target);
      flushFolderSync(options.outRoot);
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
  return { finish, discard };
}
