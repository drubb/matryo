import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { purgeOldActivity } from './activity.js';
import { purgeOldInboxItems } from './inbox.js';
import { cleanupAttachments } from './attachments.js';
import { startJob } from './jobs.js';
import { purgeExpiredTrash } from './trash.js';
import { UPLOAD_FILENAME_RE, uploadNamesIn } from './upload-refs.js';

export { UPLOAD_FILENAME_RE };

const TRASHED_FILENAME_RE = /^(\d+)__([0-9a-f-]{36}\.(?:png|jpg|webp|gif|avif))$/i;
const DEFAULT_MAX_ORPHAN_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const DEFAULT_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function getUploadsDir(): string {
  const dbPath = process.env.DATABASE_PATH?.trim() || './data/matryo.db';
  return path.join(path.dirname(path.resolve(dbPath)), 'uploads');
}

/** Detects the image type from its leading bytes. Returns the file extension or null. */
export function sniffImageExtension(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.subarray(0, 16)).toString('latin1');
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (head.startsWith('\xff\xd8\xff')) return 'jpg';
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp';
  if (/^ftypavi[fs]/.test(head.slice(4))) return 'avif';
  return null;
}

export async function saveUpload(
  bytes: Uint8Array,
  ext: string,
  dir = getUploadsDir(),
): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const filename = `${crypto.randomUUID()}.${ext}`;
  await fs.writeFile(path.join(dir, filename), bytes);
  return filename;
}

/** Lists uploads used by entries of all users, including earlier versions and items in the trash. */
export function collectReferencedUploads(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare(
      `SELECT description, preview_image FROM entries
       WHERE description LIKE '%/api/uploads/%' OR preview_image LIKE '%/api/uploads/%'`,
    )
    .all() as Array<{ description: string; preview_image: string | null }>;

  const versions = db
    .prepare(
      `SELECT description, NULL AS preview_image FROM entry_versions
       WHERE description LIKE '%/api/uploads/%'`,
    )
    .all() as typeof rows;

  const trashed = db
    .prepare(`SELECT payload_json FROM trash WHERE payload_json LIKE '%/api/uploads/%'`)
    .all() as Array<{ payload_json: string }>;
  const templates = db
    .prepare(`SELECT columns_json FROM template_contents WHERE columns_json LIKE '%/api/uploads/%'`)
    .all() as Array<{ columns_json: string }>;
  const referenced = new Set<string>();
  for (const row of [...rows, ...versions]) {
    for (const name of uploadNamesIn(row.description, row.preview_image)) referenced.add(name);
  }
  for (const row of trashed) {
    for (const name of uploadNamesIn(row.payload_json)) referenced.add(name);
  }
  for (const row of templates) {
    for (const name of uploadNamesIn(row.columns_json)) referenced.add(name);
  }
  return referenced;
}

function parseTrashedEntry(
  entryName: string,
): { originalName: string; trashedAtMs: number | null } | null {
  const stamped = TRASHED_FILENAME_RE.exec(entryName);
  if (stamped) {
    const ts = Number(stamped[1]);
    return {
      originalName: stamped[2],
      trashedAtMs: Number.isFinite(ts) ? ts : null,
    };
  }
  if (UPLOAD_FILENAME_RE.test(entryName)) {
    return { originalName: entryName, trashedAtMs: null };
  }
  return null;
}

/**
 * Restores any upload referenced by current entries from `uploads/trash/` back to `uploads/`.
 */
export async function restoreReferencedUploadsFromTrash(
  db: DatabaseSync,
  options?: { dir?: string },
): Promise<number> {
  const dir = options?.dir ?? getUploadsDir();
  const trashDir = path.join(dir, 'trash');
  let trashFiles: string[];
  try {
    trashFiles = await fs.readdir(trashDir);
  } catch {
    return 0;
  }
  if (trashFiles.length === 0) return 0;

  const referenced = collectReferencedUploads(db);
  let restored = 0;
  for (const entryName of trashFiles) {
    const parsed = parseTrashedEntry(entryName);
    if (!parsed) continue;
    if (!referenced.has(parsed.originalName.toLowerCase())) continue;

    const srcPath = path.join(trashDir, entryName);
    const destPath = path.join(dir, parsed.originalName);
    try {
      try {
        await fs.access(destPath);
        // Active file already exists; remove duplicate trashed copy
        await fs.unlink(srcPath);
      } catch {
        await fs.rename(srcPath, destPath);
      }
      restored++;
    } catch {
      // Ignore concurrent filesystem changes
    }
  }
  return restored;
}

export async function cleanupOrphanedUploads(
  db: DatabaseSync,
  options?: { dir?: string; maxAgeMs?: number; trashRetentionMs?: number; now?: number },
): Promise<{ restored: number; trashed: number; deleted: number }> {
  const dir = options?.dir ?? getUploadsDir();
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_MAX_ORPHAN_AGE_MS;
  const trashRetentionMs = options?.trashRetentionMs ?? DEFAULT_TRASH_RETENTION_MS;
  const now = options?.now ?? Date.now();
  const trashDir = path.join(dir, 'trash');

  // Always bring back any referenced files that ended up in trash/ before purging anything.
  const restored = await restoreReferencedUploadsFromTrash(db, { dir });

  // Guard against moving restored uploads before a JSON export is imported into a fresh instance.
  const nested = db.prepare('SELECT 1 AS hit FROM entries WHERE column_id IS NOT NULL').get();
  if (!nested) {
    return { restored, trashed: 0, deleted: 0 };
  }

  let files: string[];
  try {
    files = await fs.readdir(dir);
  } catch {
    return { restored, trashed: 0, deleted: 0 };
  }

  const candidateFiles = files.filter((f) => UPLOAD_FILENAME_RE.test(f));
  let trashed = 0;

  if (candidateFiles.length > 0) {
    const referenced = collectReferencedUploads(db);

    for (const filename of candidateFiles) {
      if (referenced.has(filename.toLowerCase())) continue;
      const fullPath = path.join(dir, filename);
      try {
        const stat = await fs.stat(fullPath);
        if (!stat.isFile()) continue;
        if (now - stat.mtimeMs < maxAgeMs) continue;
        await fs.mkdir(trashDir, { recursive: true });
        // Encode the trash timestamp in the filename so retention does not depend on utimes() permissions.
        const destPath = path.join(trashDir, `${now}__${filename}`);
        await fs.rename(fullPath, destPath);
        trashed++;
      } catch {
        // Ignore files moved/removed concurrently or inaccessible
      }
    }
  }

  // Permanently purge files that have been in trash/ longer than trashRetentionMs
  let deleted = 0;
  let trashFiles: string[] = [];
  try {
    trashFiles = await fs.readdir(trashDir);
  } catch {
    trashFiles = [];
  }
  for (const entryName of trashFiles) {
    const parsed = parseTrashedEntry(entryName);
    if (!parsed) continue;
    const fullPath = path.join(trashDir, entryName);
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) continue;
      const trashedAt = parsed.trashedAtMs ?? stat.mtimeMs;
      if (now - trashedAt < trashRetentionMs) continue;
      await fs.unlink(fullPath);
      db.prepare('DELETE FROM uploads WHERE filename = ?').run(parsed.originalName.toLowerCase());
      deleted++;
    } catch {
      // Ignore concurrent deletion
    }
  }

  return { restored, trashed, deleted };
}

export function scheduleUploadCleanup(db: DatabaseSync): void {
  startJob('Cleanup', DEFAULT_MAX_ORPHAN_AGE_MS, async () => {
    purgeExpiredTrash(db);
    purgeOldActivity(db);
    purgeOldInboxItems(db);
    await cleanupOrphanedUploads(db);
    await cleanupAttachments(db);
  });
}
