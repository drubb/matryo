import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { backupBeforeImport, getDb } from '#lib/server/db.js';
import {
  applyWorkspaceImport,
  parseWorkspaceExport,
  planImportedUploads,
  writeImportedUploads,
} from '#lib/server/export.js';
import { handleError, isPayloadTooLargeError } from '#lib/server/http.js';
import { queueRemotePreviewImages } from '#lib/server/preview-images.js';
import { restoreReferencedUploadsFromTrash } from '#lib/server/uploads.js';

const MAX_IMPORT_BYTES = 256 * 1024 * 1024; // 256 MB

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    if (!locals.user || !locals.sessionTokenHash) {
      return json({ error: 'Session sign-in required to import workspace data' }, { status: 403 });
    }
    const rawLength = request.headers.get('content-length');
    if (rawLength) {
      const contentLength = Number(rawLength);
      if (Number.isFinite(contentLength) && contentLength > MAX_IMPORT_BYTES) {
        return json({ error: 'Import file exceeds the 256 MB limit.' }, { status: 413 });
      }
    }

    let raw: unknown;
    try {
      raw = await request.json();
    } catch (err) {
      if (isPayloadTooLargeError(err)) {
        return json({ error: 'Import file exceeds the server BODY_SIZE_LIMIT.' }, { status: 413 });
      }
      return json({ error: 'Invalid JSON file' }, { status: 400 });
    }
    const db = getDb();
    const data = parseWorkspaceExport(raw);
    backupBeforeImport(db);
    const names = planImportedUploads(db, locals.user, data.uploads);
    const importedUploads = await writeImportedUploads(data.uploads, names);
    const summary = applyWorkspaceImport(db, locals.user, data, names);
    const restoredUploads = await restoreReferencedUploadsFromTrash(db).catch(() => 0);
    void queueRemotePreviewImages(db);
    return json({ ok: true, ...summary, importedUploads, restoredUploads });
  } catch (err) {
    if (isPayloadTooLargeError(err)) {
      return json({ error: 'Import file exceeds the server BODY_SIZE_LIMIT.' }, { status: 413 });
    }
    return handleError(err);
  }
};
