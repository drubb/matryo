import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { getBoardMembers } from '#lib/server/members.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json(getBoardMembers(getDb(), requireUser(locals), params.id));
  } catch (err) {
    return handleError(err);
  }
};
