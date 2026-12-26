import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireAdmin } from '#lib/server/http.js';
import { deleteInvite } from '#lib/server/links.js';

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    requireAdmin(locals);
    deleteInvite(getDb(), params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
