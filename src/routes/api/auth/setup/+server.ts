import { m } from '#lib/paraglide/messages.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setupSchema } from '#lib/server/schemas.js';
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
      return json({ error: m.too_many_failed_setup_attempts_please_wait() }, { status: 429 });
    }

    const db = getDb();
    if (hasAnyUser(db)) {
      return json({ error: m.account_has_already_been_created() }, { status: 409 });
    }
    ensureSetupCode(db);

    const body = await parseBody(request, setupSchema);
    if (!verifySetupCode(db, body.setupCode)) {
      recordFailedLogin(rateKey);
      return json({ error: m.invalid_setup_code() }, { status: 403 });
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
