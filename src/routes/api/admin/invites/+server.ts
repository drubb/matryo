import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createInviteSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireAdmin } from '#lib/server/http.js';
import { createInvite } from '#lib/server/links.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    requireAdmin(locals);
    const { path, expiresAt } = createInvite(getDb(), await parseBody(request, createInviteSchema));
    return json({ path, expiresAt }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
