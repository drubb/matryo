import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireSession } from '#lib/server/http.js';
import { countUnread } from '#lib/server/inbox.js';

/** Only the number, for the counter. The page of the inbox loads the items itself. */
export const GET: RequestHandler = ({ locals }) => {
  try {
    return json({ unread: countUnread(getDb(), requireSession(locals)) });
  } catch (err) {
    return handleError(err);
  }
};
