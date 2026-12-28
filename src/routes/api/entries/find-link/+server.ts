import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { findLinksByUrl } from '#lib/server/link-lookup.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ url, locals }) => {
  try {
    const user = requireUser(locals);
    const targetUrl = url.searchParams.get('url')?.trim() ?? '';
    if (!targetUrl) {
      return json({ matches: [] });
    }
    const db = getDb();
    return json({ matches: findLinksByUrl(db, user, targetUrl) });
  } catch (err) {
    return handleError(err);
  }
};
