import { m } from '#lib/paraglide/messages.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loginSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import {
  authenticateUser,
  createSession,
  setSessionCookie,
  startLoginAttempt,
} from '#lib/server/auth.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ request, cookies, getClientAddress }) => {
  try {
    const body = await parseBody(request, loginSchema);
    const attempt = startLoginAttempt(getClientAddress(), body.username);
    if (!attempt) {
      return json({ error: m.too_many_failed_login_attempts_please_wait() }, { status: 429 });
    }

    const db = getDb();
    const user = await authenticateUser(db, body.username, body.password);
    if (!user) {
      return json({ error: m.invalid_username_or_password() }, { status: 401 });
    }

    attempt.succeed();
    const rawToken = createSession(db, user.id);
    setSessionCookie(cookies, rawToken);
    return json({ username: user.username });
  } catch (err) {
    return handleError(err);
  }
};
