import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listArchivedEntries } from '#lib/server/boards.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    return json({ entries: listArchivedEntries(getDb(), user, params.id) });
  } catch (err) {
    return handleError(err);
  }
};
