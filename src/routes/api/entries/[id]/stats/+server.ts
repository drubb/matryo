import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { getEntryCascadeStats } from '#lib/server/boards.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    return json(getEntryCascadeStats(db, user, params.id));
  } catch (err) {
    return handleError(err);
  }
};
