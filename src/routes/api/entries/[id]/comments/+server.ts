import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { addComment, listComments } from '#lib/server/comments.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { commentSchema } from '#lib/server/schemas.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json({ comments: listComments(getDb(), requireUser(locals), params.id) });
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const { body } = await parseBody(request, commentSchema);
    return json(addComment(getDb(), user, params.id, body), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
