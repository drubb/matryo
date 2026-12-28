import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createEntrySchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { createEntry } from '#lib/server/boards.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { queuePreviewImageCache } from '#lib/server/preview-images.js';

export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, createEntrySchema);
    const db = getDb();
    const entry = createEntry(db, user, params.columnId, body);
    if (entry.previewImage) queuePreviewImageCache(db, [entry.id]);
    return json(entry, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
