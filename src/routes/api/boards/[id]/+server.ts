import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { getBoardDetail } from '#lib/server/boards.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params }) => {
  try {
    const db = getDb();
    return json(getBoardDetail(db, params.id));
  } catch (err) {
    return handleError(err);
  }
};
