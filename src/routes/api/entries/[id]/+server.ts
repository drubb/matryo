import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateEntrySchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { deleteEntry, getEntry, updateEntry } from '#lib/server/boards.js';
import { handleError, parseBody } from '#lib/server/http.js';
import { queuePreviewImageCache } from '#lib/server/preview-images.js';

export const GET: RequestHandler = ({ params }) => {
  try {
    return json(getEntry(getDb(), params.id));
  } catch (err) {
    return handleError(err);
  }
};

export const PATCH: RequestHandler = async ({ params, request }) => {
  try {
    const body = await parseBody(request, updateEntrySchema);
    const db = getDb();
    const entry = updateEntry(db, params.id, body);
    if (body.previewImage) queuePreviewImageCache(db, [entry.id]);
    return json(entry);
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params }) => {
  try {
    const db = getDb();
    const trashId = deleteEntry(db, params.id);
    return json({ ok: true, trashId });
  } catch (err) {
    return handleError(err);
  }
};
