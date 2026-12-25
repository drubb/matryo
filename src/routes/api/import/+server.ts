import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { importWorkspace } from '#lib/server/export.js';
import { handleError } from '#lib/server/http.js';
import { restoreReferencedUploadsFromTrash } from '#lib/server/uploads.js';

const MAX_IMPORT_BYTES = 50 * 1024 * 1024; // 50 MB

function isPayloadTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; message?: unknown };
  if (e.status === 413) return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return /BODY_SIZE_LIMIT|Payload Too Large|Content-length.*exceeds/i.test(msg);
}

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    if (!locals.user || !locals.sessionTokenHash) {
      return json({ error: 'Session sign-in required to import workspace data' }, { status: 403 });
    }
    const rawLength = request.headers.get('content-length');
    if (rawLength) {
      const contentLength = Number(rawLength);
      if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BYTES) {
        return json(
          { error: 'Import file exceeds the 50 MB limit.' },
          { status: 413 },
        );
      }
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch (err) {
      if (isPayloadTooLargeError(err)) {
        return json(
          { error: 'Import file exceeds the server BODY_SIZE_LIMIT.' },
          { status: 413 },
        );
      }
      return json({ error: 'Invalid JSON file' }, { status: 400 });
    }
    const db = getDb();
    const summary = importWorkspace(db, raw);
    const restoredUploads = await restoreReferencedUploadsFromTrash(db).catch(() => 0);
    return json({ ok: true, ...summary, restoredUploads });
  } catch (err) {
    if (isPayloadTooLargeError(err)) {
      return json(
        { error: 'Import file exceeds the server BODY_SIZE_LIMIT.' },
        { status: 413 },
      );
    }
    return handleError(err);
  }
};
