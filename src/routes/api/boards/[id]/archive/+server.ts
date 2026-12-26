import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listArchivedEntries } from '#lib/server/boards.js';
import { getDb } from '#lib/server/db.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params }) => {
  try {
    return json({ entries: listArchivedEntries(getDb(), params.id) });
  } catch (err) {
    return handleError(err);
  }
};
