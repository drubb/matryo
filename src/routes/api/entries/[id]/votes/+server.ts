import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { listVoters, setVote } from '#lib/server/votes.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json({ voters: listVoters(getDb(), requireUser(locals), params.id) });
  } catch (err) {
    return handleError(err);
  }
};

/** Votes for the entry. Everyone has one vote, so sending this twice changes nothing. */
export const PUT: RequestHandler = ({ params, locals }) => {
  try {
    return json({ voters: setVote(getDb(), requireUser(locals), params.id, true) });
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    return json({ voters: setVote(getDb(), requireUser(locals), params.id, false) });
  } catch (err) {
    return handleError(err);
  }
};
