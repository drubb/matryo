import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError } from '#lib/server/http.js';
import { emptyTrash, listTrash } from '#lib/server/trash.js';

export const GET: RequestHandler = () => {
  try {
    return json({ items: listTrash(getDb()) });
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = () => {
  try {
    return json({ ok: true, deleted: emptyTrash(getDb()) });
  } catch (err) {
    return handleError(err);
  }
};
