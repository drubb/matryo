import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { emptyTrash, listTrash } from '#lib/server/trash.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireUser(locals);
    return json({ items: listTrash(getDb(), user) });
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ locals }) => {
  try {
    const user = requireUser(locals);
    return json({ ok: true, deleted: emptyTrash(getDb(), user) });
  } catch (err) {
    return handleError(err);
  }
};
