import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listActivity } from '#lib/server/activity.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';

/** What happened on a shared board. `before` is the ID of the last item on the previous page. */
export const GET: RequestHandler = ({ params, url, locals }) => {
  try {
    const before = Number(url.searchParams.get('before')) || null;
    return json(listActivity(getDb(), requireUser(locals), params.id, before));
  } catch (err) {
    return handleError(err);
  }
};
