import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateLabelSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { deleteLabel, updateLabel } from '#lib/server/labels.js';

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, updateLabelSchema);
    return json(updateLabel(getDb(), user, params.id, body));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    deleteLabel(getDb(), user, params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
