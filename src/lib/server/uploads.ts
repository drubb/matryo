import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const UPLOAD_FILENAME_RE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/i;
const UPLOAD_REF_RE = /\/api\/uploads\/([0-9a-f-]{36}\.(?:png|jpg|webp|gif))/gi;
const DEFAULT_MAX_ORPHAN_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

let cleanupScheduled = false;

export function getUploadsDir(): string {
  const dbPath = process.env.DATABASE_PATH?.trim() || './data/matryo.db';
  return path.join(path.dirname(path.resolve(dbPath)), 'uploads');
}

export async function cleanupOrphanedUploads(
  db: DatabaseSync,
  options?: { dir?: string; maxAgeMs?: number; now?: number },
): Promise<number> {
  const dir = options?.dir ?? getUploadsDir();
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_MAX_ORPHAN_AGE_MS;
  const now = options?.now ?? Date.now();

  let files: string[];
  try {
    files = await fs.readdir(dir);
  } catch {
    return 0;
  }

  const candidateFiles = files.filter((f) => UPLOAD_FILENAME_RE.test(f));
  if (candidateFiles.length === 0) return 0;

  const referenced = new Set<string>();
  const rows = db
    .prepare(
      `SELECT description, preview_image FROM entries
       WHERE description LIKE '%/api/uploads/%' OR preview_image LIKE '%/api/uploads/%'`,
    )
    .all() as Array<{ description: string; preview_image: string | null }>;

  for (const row of rows) {
    for (const field of [row.description, row.preview_image]) {
      if (!field) continue;
      UPLOAD_REF_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = UPLOAD_REF_RE.exec(field)) !== null) {
        referenced.add(match[1].toLowerCase());
      }
    }
  }

  let deleted = 0;
  for (const filename of candidateFiles) {
    if (referenced.has(filename.toLowerCase())) continue;
    const fullPath = path.join(dir, filename);
    try {
      const stat = await fs.stat(fullPath);
      if (!stat.isFile()) continue;
      if (now - stat.mtimeMs < maxAgeMs) continue;
      await fs.unlink(fullPath);
      deleted++;
    } catch {
      // Ignore files removed concurrently or inaccessible
    }
  }
  return deleted;
}

export function scheduleUploadCleanup(db: DatabaseSync): void {
  if (cleanupScheduled) return;
  cleanupScheduled = true;

  const run = () => {
    void cleanupOrphanedUploads(db).catch((err) => {
      console.error('[matryo] Orphaned upload cleanup failed:', err);
    });
  };

  run();
  const timer = setInterval(run, DEFAULT_MAX_ORPHAN_AGE_MS);
  timer.unref?.();
}
