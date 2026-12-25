import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setupSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import {
  createSession,
  createSingleUser,
  setSessionCookie,
  SetupAlreadyCompletedError,
} from '#lib/server/auth.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ request, cookies }) => {
  try {
    const body = await parseBody(request, setupSchema);
    const db = getDb();
    const user = createSingleUser(db, body.username, body.password);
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
