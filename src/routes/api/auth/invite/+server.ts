import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { acceptInviteSchema } from '#lib/server/schemas.js';
import { setSessionCookie } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody } from '#lib/server/http.js';
import { acceptInvite } from '#lib/server/users.js';

export const POST: RequestHandler = async ({ request, cookies }) => {
  try {
    const body = await parseBody(request, acceptInviteSchema);
    setSessionCookie(cookies, await acceptInvite(getDb(), body));
    return json({ ok: true }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
