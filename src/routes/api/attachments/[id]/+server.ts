import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { openAttachment, setAttachmentRemoved } from '#lib/server/attachments.js';
import { getDb } from '#lib/server/db.js';
import { sendAttachment } from '#lib/server/file-responses.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = async ({ params, locals }) => {
  try {
    return await sendAttachment(openAttachment(getDb(), requireUser(locals), params.id));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    setAttachmentRemoved(getDb(), requireUser(locals), params.id, true);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
