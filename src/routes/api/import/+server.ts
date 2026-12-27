import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getFilesDir, receiveFile } from '#lib/server/attachments.js';
import type { SessionUser } from '#lib/server/auth.js';
import { backupBeforeImport, getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import {
  applyWorkspaceImport,
  filesInExport,
  imagesInJson,
  parseWorkspaceExport,
  planImportedUploads,
  readZipExport,
  writeImportedFiles,
  writeImportedUploads,
} from '#lib/server/export.js';
import { handleError, isPayloadTooLargeError, requireSession } from '#lib/server/http.js';
import { queueRemotePreviewImages } from '#lib/server/preview-images.js';
import { restoreReferencedUploadsFromTrash } from '#lib/server/uploads.js';
import { ZipReader } from '#lib/server/zip.js';

const MAX_JSON_BYTES = 256 * 1024 * 1024; // 256 MB
/** ZIP files are not kept in memory, so the server's BODY_SIZE_LIMIT is what counts. */
const MAX_ZIP_BYTES = Infinity;

const tooLarge = () => new DomainError(413, m.import_file_is_larger_than_the_body());

async function importJson(request: Request, user: SessionUser) {
  if (Number(request.headers.get('content-length')) > MAX_JSON_BYTES) {
    throw new DomainError(413, m.import_file_exceeds_the_256_mb_limit());
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch (err) {
    throw isPayloadTooLargeError(err) ? tooLarge() : new DomainError(400, m.invalid_json_file());
  }
  const db = getDb();
  const data = parseWorkspaceExport(raw);
  backupBeforeImport(db);
  const images = imagesInJson(data);
  const names = planImportedUploads(db, user, images);
  const importedUploads = await writeImportedUploads(images, names);
  return { ...applyWorkspaceImport(db, user, data, names), importedUploads, importedFiles: 0 };
}

async function importZip(request: Request, user: SessionUser) {
  const file = path.join(getFilesDir(), `${crypto.randomUUID()}.part`);
  await receiveFile(request.body, file, MAX_ZIP_BYTES, tooLarge);
  try {
    const zip = await ZipReader.open(file);
    try {
      const db = getDb();
      const { data, images, folder } = await readZipExport(zip);
      backupBeforeImport(db);
      const names = planImportedUploads(db, user, images);
      const importedUploads = await writeImportedUploads(images, names);
      const attached = filesInExport(data);
      const files = await writeImportedFiles(zip, folder, attached);
      return {
        ...applyWorkspaceImport(db, user, data, names, files),
        importedUploads,
        importedFiles: attached.length,
      };
    } finally {
      await zip.close();
    }
  } finally {
    await fs.rm(file, { force: true });
  }
}

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const isZip = request.headers.get('content-type')?.startsWith('application/zip');
    const summary = await (isZip ? importZip : importJson)(request, user);
    const db = getDb();
    const restoredUploads = await restoreReferencedUploadsFromTrash(db).catch(() => 0);
    void queueRemotePreviewImages(db);
    return json({ ok: true, ...summary, restoredUploads });
  } catch (err) {
    return handleError(err);
  }
};
