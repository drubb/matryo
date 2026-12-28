import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { deleteComment, updateComment } from '#lib/server/comments.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { commentSchema } from '#lib/server/schemas.js';

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const { body } = await parseBody(request, commentSchema);
    return json(updateComment(getDb(), user, params.id, params.commentId, body));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    deleteComment(getDb(), requireUser(locals), params.id, params.commentId);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
