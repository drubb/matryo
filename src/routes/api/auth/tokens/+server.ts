import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createApiTokenSchema } from '#lib/server/schemas.js';
import { createApiToken, listApiTokens } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireSession(locals);
    return json({ tokens: listApiTokens(getDb(), user.id) });
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const body = await parseBody(request, createApiTokenSchema);
    return json(createApiToken(getDb(), user.id, body), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
