import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { revokeApiToken } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireSession } from '#lib/server/http.js';

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireSession(locals);
    revokeApiToken(getDb(), user.id, params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
