import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { searchEntries } from '#lib/server/boards.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = ({ url }) => {
  try {
    const q = (url.searchParams.get('q') ?? '').trim();
    if (!q) {
      return json({ results: [] });
    }
    const db = getDb();
    return json({ results: searchEntries(db, q, 30) });
  } catch (err) {
    return handleError(err);
  }
};
