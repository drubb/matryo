import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { getBoardTree } from '#lib/server/boards.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = () => {
  try {
    const db = getDb();
    return json({ tree: getBoardTree(db) });
  } catch (err) {
    return handleError(err);
  }
};
