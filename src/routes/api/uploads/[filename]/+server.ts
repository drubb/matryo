import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { notFound, sendUpload } from '#lib/server/file-responses.js';
import { canReadUpload } from '#lib/server/upload-access.js';
import { UPLOAD_FILENAME_RE } from '#lib/server/uploads.js';

export const GET: RequestHandler = ({ params, locals, url }) => {
  const { filename } = params;
  const isAllowed =
    UPLOAD_FILENAME_RE.test(filename) &&
    locals.user &&
    canReadUpload(getDb(), locals.user, filename);
  return isAllowed ? sendUpload(filename, url, 'private, max-age=31536000, immutable') : notFound();
};
