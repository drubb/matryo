import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { countUnread, markAsRead } from '#lib/server/inbox.js';
import { markAsReadSchema } from '#lib/server/schemas.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const target = await parseBody(request, markAsReadSchema);
    const db = getDb();
    markAsRead(db, user, target);
    return json({ unread: countUnread(db, user) });
  } catch (err) {
    return handleError(err);
  }
};
