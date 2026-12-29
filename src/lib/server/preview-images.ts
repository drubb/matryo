import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ownerIdOf } from './access.js';
import { notifyEntry } from './events.js';
import { fetchRemoteImage } from './link-preview.js';
import { prepareImage, registerImage } from './image-uploads.js';
import { linkUpload } from './upload-access.js';
import { getUploadsDir, saveUpload } from './uploads.js';

interface CacheOptions {
  fetchImage?: (url: string) => Promise<Uint8Array>;
  dir?: string;
}

/**
 * Copies a link's remote preview image into the uploads folder and points the entry at the copy.
 * The page then loads without contacting the linked site. If anything fails, the remote URL stays.
 */
export async function cachePreviewImage(
  db: DatabaseSync,
  entryId: string,
  options: CacheOptions = {},
): Promise<boolean> {
  const row = db
    .prepare(`SELECT preview_image FROM entries WHERE id = ? AND preview_image LIKE 'http%'`)
    .get(entryId) as { preview_image: string } | undefined;
  if (!row) return false;

  const bytes = await (options.fetchImage ?? fetchRemoteImage)(row.preview_image);
  const image = await prepareImage(bytes, { keepDetails: false });
  if (!image) return false;

  const dir = options.dir ?? getUploadsDir();
  const filename = await saveUpload(image.bytes, image.ext, dir);
  const res = db
    .prepare('UPDATE entries SET preview_image = ? WHERE id = ? AND preview_image = ?')
    .run(`/api/uploads/${filename}`, entryId, row.preview_image);
  if (Number(res.changes) === 0) {
    // The entry was edited or deleted during the download.
    await fs.rm(path.join(dir, filename), { force: true });
    return false;
  }
  registerImage(db, filename, ownerIdOf(db, entryId), image);
  linkUpload(db, entryId, filename);
  notifyEntry(db, entryId, { sidebar: false });
  return true;
}

let queue: Promise<unknown> = Promise.resolve();

/** Caches preview images in the background, one at a time. Resolves when all of them are done. */
export function queuePreviewImageCache(
  db: DatabaseSync,
  entryIds: string[],
  options: CacheOptions = {},
): Promise<unknown> {
  for (const id of entryIds) {
    queue = queue.then(() => cachePreviewImage(db, id, options)).catch(() => false);
  }
  return queue;
}

/** Caches the images of all links that still point to another site, for example after an import. */
export function queueRemotePreviewImages(
  db: DatabaseSync,
  options: CacheOptions = {},
): Promise<unknown> {
  const rows = db
    .prepare(`SELECT id FROM entries WHERE type = 'link' AND preview_image LIKE 'http%'`)
    .all() as Array<{ id: string }>;
  return queuePreviewImageCache(
    db,
    rows.map((r) => r.id),
    options,
  );
}

let backfillScheduled = false;

/** Once per server start, caches images that are still remote, such as earlier failed downloads. */
export function schedulePreviewImageBackfill(db: DatabaseSync): void {
  if (backfillScheduled) return;
  backfillScheduled = true;
  void queueRemotePreviewImages(db);
}
