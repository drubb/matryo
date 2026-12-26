import fs from 'node:fs/promises';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

// Used by scripts/backup.mjs and, for scheduled backups, by the server.

/** Copies everything in a single step, so changes by the server cannot make it start over. */
const ALL_PAGES = 0x7fffffff;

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
 * Saves a consistent copy of the database and `uploads/` in a new folder, while the server may be
 * running. The folder gets its name at the very end, so an incomplete backup never looks like one.
 *
 * @param {{ dbPath: string, outRoot: string, prefix: string, now?: Date }} options
 * @returns {Promise<string>} The path of the backup.
 */
export async function createBackup({ dbPath, outRoot, prefix, now = new Date() }) {
  const uploads = path.join(path.dirname(dbPath), 'uploads');
  const inUploads = path.relative(uploads, outRoot);
  if (!inUploads.startsWith('..') && !path.isAbsolute(inUploads)) {
    throw new Error(`Backups cannot be stored inside ${uploads}`);
  }

  const target = path.join(outRoot, `${prefix}${now.toISOString().replace(/[:.]/g, '-')}`);
  const partial = `${target}.partial`;
  await fs.mkdir(partial, { recursive: true });
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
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
