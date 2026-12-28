import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody } from '#lib/server/http.js';
import { readPublicVoter, setPublicVotes, setVisitorCookie } from '#lib/server/visitor-votes.js';
import { setVotesSchema } from '#lib/server/schemas.js';

/** Sets the number of votes from somebody with a public link. */
export const PUT: RequestHandler = async ({
  params,
  request,
  cookies,
  locals,
  getClientAddress,
}) => {
  try {
    const { count } = await parseBody(request, setVotesSchema);
    const voter = readPublicVoter(cookies, locals);
    const { newVisitor } = setPublicVotes(
      getDb(),
      params.token,
      params.id,
      count,
      voter,
      getClientAddress(),
    );
    if (newVisitor) setVisitorCookie(cookies, newVisitor);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
