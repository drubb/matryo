import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { findLinksByUrl } from '#lib/server/boards.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = ({ url }) => {
  try {
    const targetUrl = url.searchParams.get('url')?.trim() ?? '';
    if (!targetUrl) {
      return json({ matches: [] });
    }
    const db = getDb();
    return json({ matches: findLinksByUrl(db, targetUrl) });
  } catch (err) {
    return handleError(err);
  }
};
