import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateTemplateSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { deleteTemplate, getTemplateDetail, updateTemplate } from '#lib/server/templates.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json(getTemplateDetail(getDb(), requireUser(locals), params.id));
  } catch (err) {
    return handleError(err);
  }
};

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, updateTemplateSchema);
    return json(updateTemplate(getDb(), user, params.id, body));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    deleteTemplate(db, user, params.id, { isAdmin: user.role === 'admin' });
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
