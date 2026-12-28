import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { updateVoting } from '#lib/server/votes.js';
import { votingSchema } from '#lib/server/schemas.js';

export const PUT: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const input = await parseBody(request, votingSchema);
    return json({ voting: updateVoting(getDb(), user, params.id, input) });
  } catch (err) {
    return handleError(err);
  }
};
