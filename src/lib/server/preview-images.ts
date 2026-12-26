import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fetchRemoteImage } from './link-preview.js';
import { getUploadsDir, saveUpload, sniffImageExtension } from './uploads.js';

/**
 * Copies a link's remote preview image into the uploads folder and points the entry at the copy.
 * The page then loads without contacting the linked site. If anything fails, the remote URL stays.
 */
export async function cachePreviewImage(
  db: DatabaseSync,
  entryId: string,
  options: { fetchImage?: (url: string) => Promise<Uint8Array>; dir?: string } = {},
): Promise<boolean> {
  const row = db
    .prepare(`SELECT preview_image FROM entries WHERE id = ? AND preview_image LIKE 'http%'`)
    .get(entryId) as { preview_image: string } | undefined;
  if (!row) return false;

  const bytes = await (options.fetchImage ?? fetchRemoteImage)(row.preview_image);
  const ext = sniffImageExtension(bytes);
  if (!ext) return false;

  const dir = options.dir ?? getUploadsDir();
  const filename = await saveUpload(bytes, ext, dir);
  const res = db
    .prepare('UPDATE entries SET preview_image = ? WHERE id = ? AND preview_image = ?')
    .run(`/api/uploads/${filename}`, entryId, row.preview_image);
  if (Number(res.changes) === 0) {
    // The entry was edited or deleted during the download.
    await fs.rm(path.join(dir, filename), { force: true });
    return false;
  }
  return true;
}

let queue: Promise<unknown> = Promise.resolve();

/** Caches preview images in the background, one at a time. */
export function queuePreviewImageCache(db: DatabaseSync, entryIds: string[]): void {
  for (const id of entryIds) {
    queue = queue.then(() => cachePreviewImage(db, id)).catch(() => false);
  }
}

let backfillScheduled = false;

/** Once per server start, caches images of links that were saved before caching existed. */
export function schedulePreviewImageBackfill(db: DatabaseSync): void {
  if (backfillScheduled) return;
  backfillScheduled = true;
  const rows = db
    .prepare(`SELECT id FROM entries WHERE type = 'link' AND preview_image LIKE 'http%'`)
    .all() as Array<{ id: string }>;
  queuePreviewImageCache(
    db,
    rows.map((r) => r.id),
  );
}
