import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { resetPasswordSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody } from '#lib/server/http.js';
import { resetPassword } from '#lib/server/users.js';

export const POST: RequestHandler = async ({ request }) => {
  try {
    await resetPassword(getDb(), await parseBody(request, resetPasswordSchema));
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
