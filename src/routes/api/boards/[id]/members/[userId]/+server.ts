import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { removeBoardMember, setBoardMember } from '#lib/server/members.js';
import { setMemberSchema } from '#lib/server/schemas.js';

export const PUT: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const { role } = await parseBody(request, setMemberSchema);
    setBoardMember(getDb(), user, params.id, Number(params.userId), role);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};

/** Members can use this with `me` instead of an ID to leave a board. */
export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const userId = params.userId === 'me' ? user.id : Number(params.userId);
    removeBoardMember(getDb(), user, params.id, userId);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
