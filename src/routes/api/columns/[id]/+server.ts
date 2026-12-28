import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateColumnSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { deleteColumn, updateColumn } from '#lib/server/columns.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, updateColumnSchema);
    const db = getDb();
    const column = updateColumn(db, user, params.id, body);
    return json(column);
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    const trashId = deleteColumn(db, user, params.id);
    return json({ ok: true, trashId });
  } catch (err) {
    return handleError(err);
  }
};
