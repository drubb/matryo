import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { getColumnCascadeStats } from '#lib/server/columns.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    return json(getColumnCascadeStats(db, user, params.id));
  } catch (err) {
    return handleError(err);
  }
};
