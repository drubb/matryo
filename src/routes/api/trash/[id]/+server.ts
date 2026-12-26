import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError } from '#lib/server/http.js';
import { deleteTrashItem } from '#lib/server/trash.js';

export const DELETE: RequestHandler = ({ params }) => {
  try {
    deleteTrashItem(getDb(), params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
