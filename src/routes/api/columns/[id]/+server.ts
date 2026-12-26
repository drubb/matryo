import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateColumnSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { deleteColumn, updateColumn } from '#lib/server/boards.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const PATCH: RequestHandler = async ({ params, request }) => {
  try {
    const body = await parseBody(request, updateColumnSchema);
    const db = getDb();
    const column = updateColumn(db, params.id, body);
    return json(column);
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params }) => {
  try {
    const db = getDb();
    const trashId = deleteColumn(db, params.id);
    return json({ ok: true, trashId });
  } catch (err) {
    return handleError(err);
  }
};
