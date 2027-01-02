import fs from 'node:fs';
import path from 'node:path';
import { isUploadFolder } from '../../../scripts/create-backup.mjs';
import { getSiteIconsDir } from './site-icons.js';
import { getThumbnailsDir } from './thumbnails.js';
import { getUploadsDir } from './uploads.js';

/** All files next to the database, for a reset and for restoring a backup. */

/** A folder can be a link to another disk. Its files are listed then, but not the link. */
export function listFilesIn(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const file = path.join(dir, item.name);
    return isUploadFolder(item) ? listFilesIn(file) : [file];
  });
}

/** Lists uploads, and the site icons and thumbnails that can be made again. */
export const listDataFiles = () =>
  [getUploadsDir(), getSiteIconsDir(), getThumbnailsDir()].flatMap(listFilesIn);

/** The part of a name that stays the same in the trash and for thumbnails. */
const fileIdOf = (file: string) =>
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(path.basename(file))?.[0];

/** Returns false if it could not be removed. The log has the details then. */
export async function removeFile(file: string): Promise<boolean> {
  try {
    await fs.promises.rm(file, { recursive: true, force: true });
    return true;
  } catch (err) {
    console.error(`[matryo] Could not delete ${file}:`, err);
    return false;
  }
}

/** Removes old files. Returns false if some are left. */
export async function removeDataFiles(files: string[], keep: string[] = []): Promise<boolean> {
  let isComplete = true;
  for (const file of files) {
    if (!(await removeFile(file))) isComplete = false;
  }
  // Requests that were still running can have stored a thumbnail of an old image since
  const oldIds = new Set(files.map(fileIdOf));
  for (const file of keep) oldIds.delete(fileIdOf(file));
  oldIds.delete(undefined);
  for (const file of listDataFiles()) {
    if (oldIds.has(fileIdOf(file)) && !(await removeFile(file))) isComplete = false;
  }
  return isComplete;
}
