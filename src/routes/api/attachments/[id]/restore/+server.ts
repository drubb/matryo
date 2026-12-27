import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setAttachmentRemoved } from '#lib/server/attachments.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const POST: RequestHandler = ({ params, locals }) => {
  try {
    return json(setAttachmentRemoved(getDb(), requireUser(locals), params.id, false));
  } catch (err) {
    return handleError(err);
  }
};
