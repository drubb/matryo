import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateEntrySchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { deleteEntry, getEntry, updateEntry } from '#lib/server/boards.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { queuePreviewImageCache } from '#lib/server/preview-images.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    return json(getEntry(getDb(), user, params.id));
  } catch (err) {
    return handleError(err);
  }
};

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, updateEntrySchema);
    const db = getDb();
    const entry = updateEntry(db, user, params.id, body);
    if (body.previewImage) queuePreviewImageCache(db, [entry.id]);
    return json(entry);
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    const trashId = deleteEntry(db, user, params.id);
    return json({ ok: true, trashId });
  } catch (err) {
    return handleError(err);
  }
};
