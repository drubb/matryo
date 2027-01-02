import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { sniffImageExtension } from './image-type.js';
import { convertImage } from './images.js';
import { shouldJobsStop, startJob } from './jobs.js';
import { registerUpload } from './upload-access.js';
import { getUploadsDir, saveUpload, UPLOAD_FILENAME_RE } from './uploads.js';

/**
 * Stores images as WebP and without metadata. `converted_uploads` lists the files that need no more
 * work. All others are converted by a daily job: the ones from before version 20 of the database,
 * and those from imports.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function markConverted(db: DatabaseSync, filename: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO converted_uploads (filename)
     SELECT filename FROM uploads WHERE filename = ?`,
  ).run(filename);
}

/** What to store for a new image, or null if it cannot be read. */
export async function prepareImage(
  bytes: Uint8Array,
  options: { keepDetails: boolean },
): Promise<{ bytes: Uint8Array; ext: string; done: boolean } | null> {
  const result = await convertImage(bytes, options);
  if (result.kind === 'unreadable') return null;
  if (result.kind === 'converted') return { bytes: result.bytes, ext: 'webp', done: true };
  return { bytes, ext: sniffImageExtension(bytes)!, done: result.kind === 'kept' };
}

/** Records an image from `prepareImage` after it was saved. */
export function registerImage(
  db: DatabaseSync,
  filename: string,
  userId: number | null,
  { done }: { done: boolean },
): void {
  registerUpload(db, filename, userId);
  if (done) markConverted(db, filename);
}

/** Stores an image that somebody uploaded. Returns its file name, or null if it cannot be read. */
export async function addImage(
  db: DatabaseSync,
  userId: number,
  bytes: Uint8Array,
  dir = getUploadsDir(),
): Promise<string | null> {
  const image = await prepareImage(bytes, { keepDetails: true });
  if (!image) return null;
  const filename = await saveUpload(image.bytes, image.ext, dir);
  registerImage(db, filename, userId, image);
  return filename;
}

/** Puts new content into a file. There is a complete file at any time. */
async function replaceFile(file: string, bytes: Uint8Array): Promise<void> {
  const tmp = `${file}.tmp`;
  try {
    await fs.writeFile(tmp, bytes, { flush: true });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Converts images that are stored already, one at a time. They keep their names, even if the
 * extension is no longer right, since texts, earlier versions, and exports contain them.
 */
export async function convertStoredImages(
  db: DatabaseSync,
  dir = getUploadsDir(),
): Promise<{ converted: number; unreadable: number }> {
  const waiting = db
    .prepare(
      `SELECT filename, EXISTS (
         SELECT 1 FROM entries WHERE preview_image = '/api/uploads/' || filename
       ) AS is_preview
       FROM uploads WHERE filename NOT IN (SELECT filename FROM converted_uploads)`,
    )
    .all() as Array<{ filename: string; is_preview: number }>;

  const result = { converted: 0, unreadable: 0 };
  let saved = 0;
  for (const { filename, is_preview } of waiting) {
    if (shouldJobsStop()) break;
    if (!UPLOAD_FILENAME_RE.test(filename)) continue;
    const file = path.join(dir, filename);
    // Files in the trash get their turn when they come back
    const bytes = await fs.readFile(file).catch(() => null);
    if (!bytes) continue;
    const image = await convertImage(bytes, { keepDetails: !is_preview });
    if (image.kind === 'unavailable') break;
    if (image.kind === 'converted') {
      await replaceFile(file, image.bytes);
      result.converted += 1;
      saved += bytes.byteLength - image.bytes.byteLength;
    } else if (image.kind === 'unreadable') {
      result.unreadable += 1;
    }
    markConverted(db, filename);
  }

  if (result.converted > 0) {
    const mb = (saved / 1024 / 1024).toFixed(1);
    console.log(`[matryo] Converted ${result.converted} images to WebP, which saves ${mb} MB.`);
  }
  if (result.unreadable > 0) {
    console.warn(`[matryo] ${result.unreadable} images cannot be read and stay as they are.`);
  }
  return result;
}

export function scheduleImageConversion(db: DatabaseSync): void {
  startJob('Image conversion', DAY_MS, () => convertStoredImages(db));
}
