import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setupSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import {
  clearFailedLogins,
  createSession,
  createFirstUser,
  ensureSetupCode,
  hasAnyUser,
  isLoginRateLimited,
  recordFailedLogin,
  setSessionCookie,
  SetupAlreadyCompletedError,
  verifySetupCode,
} from '#lib/server/auth.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ request, cookies, getClientAddress }) => {
  try {
    const clientIp = getClientAddress();
    const rateKey = `setup:${clientIp}`;
    if (isLoginRateLimited(rateKey)) {
      return json(
        { error: 'Too many failed setup attempts. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    const db = getDb();
    if (hasAnyUser(db)) {
      return json({ error: 'Account has already been created' }, { status: 409 });
    }
    ensureSetupCode(db);

    const body = await parseBody(request, setupSchema);
    if (!verifySetupCode(db, body.setupCode)) {
      recordFailedLogin(rateKey);
      return json({ error: 'Invalid setup code' }, { status: 403 });
    }

    const user = await createFirstUser(db, body.username, body.password);
    clearFailedLogins(rateKey);
    const rawToken = createSession(db, user.id);
    setSessionCookie(cookies, rawToken);
    return json({ username: user.username }, { status: 201 });
  } catch (err) {
    if (err instanceof SetupAlreadyCompletedError) {
      return json({ error: err.message }, { status: 409 });
    }
    return handleError(err);
  }
};
