import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { searchEntries } from '#lib/server/boards.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ url, locals }) => {
  try {
    const user = requireUser(locals);
    const q = (url.searchParams.get('q') ?? '').trim();
    if (!q) {
      return json({ results: [] });
    }
    const db = getDb();
    return json({ results: searchEntries(db, user, q, 30) });
  } catch (err) {
    return handleError(err);
  }
};
