import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireSession } from '#lib/server/http.js';
import { removeAllVotes } from '#lib/server/votes.js';

/** Not for API tokens, since these votes are gone for good. */
export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    removeAllVotes(getDb(), requireSession(locals), params.id);
    return json({ success: true });
  } catch (err) {
    return handleError(err);
  }
};
