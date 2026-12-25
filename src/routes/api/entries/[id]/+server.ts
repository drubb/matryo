import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateEntrySchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { deleteEntry, updateEntry } from '#lib/server/boards.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const PATCH: RequestHandler = async ({ params, request }) => {
  try {
    const body = await parseBody(request, updateEntrySchema);
    const db = getDb();
    const entry = updateEntry(db, params.id, body);
    return json(entry);
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params }) => {
  try {
    const db = getDb();
    deleteEntry(db, params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
