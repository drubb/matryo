import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loginSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import {
  authenticateUser,
  clearFailedLogins,
  createSession,
  isLoginRateLimited,
  recordFailedLogin,
  setSessionCookie,
} from '#lib/server/auth.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ request, cookies, getClientAddress }) => {
  try {
    const clientIp = getClientAddress();
    if (isLoginRateLimited(clientIp)) {
      return json(
        { error: 'Too many failed login attempts. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, loginSchema);
    const db = getDb();
    const user = authenticateUser(db, body.username, body.password);
    if (!user) {
      recordFailedLogin(clientIp);
      return json({ error: 'Invalid username or password' }, { status: 401 });
    }

    clearFailedLogins(clientIp);
    const rawToken = createSession(db, user.id);
    setSessionCookie(cookies, rawToken);
    return json({ username: user.username });
  } catch (err) {
    return handleError(err);
  }
};
