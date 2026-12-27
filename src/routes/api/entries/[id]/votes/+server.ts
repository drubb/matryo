import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { listVoters, setVotes } from '#lib/server/votes.js';
import { setVotesSchema } from '#lib/types.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json({ voters: listVoters(getDb(), requireUser(locals), params.id) });
  } catch (err) {
    return handleError(err);
  }
};

/** Sets the number of votes from the user, which is one without a body. */
export const PUT: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const { count } = request.body ? await parseBody(request, setVotesSchema) : { count: 1 };
    return json({ voters: setVotes(getDb(), user, params.id, count) });
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    return json({ voters: setVotes(getDb(), requireUser(locals), params.id, 0) });
  } catch (err) {
    return handleError(err);
  }
};
