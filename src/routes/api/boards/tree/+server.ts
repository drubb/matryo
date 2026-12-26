import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { getBoardTree } from '#lib/server/boards.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    return json({ tree: getBoardTree(db, user) });
  } catch (err) {
    return handleError(err);
  }
};
