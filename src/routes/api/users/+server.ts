import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { listPeople } from '#lib/server/members.js';

/** Names of the other active accounts, to share boards with them. */
export const GET: RequestHandler = ({ locals }) => {
  try {
    return json({ people: listPeople(getDb(), requireUser(locals)) });
  } catch (err) {
    return handleError(err);
  }
};
