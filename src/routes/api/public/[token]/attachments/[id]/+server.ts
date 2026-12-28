import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { sendAttachment } from '#lib/server/file-responses.js';
import { handleError } from '#lib/server/http.js';
import { openPublicAttachment } from '#lib/server/public-boards.js';

export const GET: RequestHandler = async ({ params }) => {
  try {
    return await sendAttachment(openPublicAttachment(getDb(), params.token, params.id));
  } catch (err) {
    return handleError(err);
  }
};
