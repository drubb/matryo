import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { notFound, sendUpload } from '#lib/server/file-responses.js';
import { canReadPublicUpload } from '#lib/server/public-boards.js';
import { UPLOAD_FILENAME_RE } from '#lib/server/uploads.js';

export const GET: RequestHandler = ({ params: { token, filename }, url }) => {
  const isAllowed =
    UPLOAD_FILENAME_RE.test(filename) && canReadPublicUpload(getDb(), token, filename);
  // Only kept for a short time, since the link can be revoked
  return isAllowed ? sendUpload(filename, url, 'private, max-age=300') : notFound();
};
