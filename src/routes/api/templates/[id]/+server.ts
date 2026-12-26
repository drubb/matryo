import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { deleteTemplate } from '#lib/server/templates.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    deleteTemplate(db, user, params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
