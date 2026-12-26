import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { deleteTrashItem } from '#lib/server/trash.js';

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    deleteTrashItem(getDb(), user, params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
