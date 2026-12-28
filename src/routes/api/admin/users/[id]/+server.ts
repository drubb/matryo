import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateUserSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireAdmin } from '#lib/server/http.js';
import { deleteUser, updateUser } from '#lib/server/users.js';

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    requireAdmin(locals);
    const body = await parseBody(request, updateUserSchema);
    return json(updateUser(getDb(), Number(params.id), body));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    requireAdmin(locals);
    deleteUser(getDb(), Number(params.id));
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
