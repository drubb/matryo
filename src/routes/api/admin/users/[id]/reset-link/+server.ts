import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireAdmin } from '#lib/server/http.js';
import { createResetLink } from '#lib/server/links.js';

export const POST: RequestHandler = ({ params, locals }) => {
  try {
    requireAdmin(locals);
    const { path, expiresAt } = createResetLink(getDb(), Number(params.id));
    return json({ path, expiresAt }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
