import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { generateApiToken, getApiTokenStatus, revokeApiToken } from '#lib/server/auth.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    if (!locals.user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }
    const db = getDb();
    return json(getApiTokenStatus(db, locals.user.id));
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = ({ locals }) => {
  try {
    if (!locals.user || !locals.sessionTokenHash) {
      return json({ error: 'Session sign-in required to manage API tokens' }, { status: 403 });
    }
    const db = getDb();
    return json(generateApiToken(db, locals.user.id));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ locals }) => {
  try {
    if (!locals.user || !locals.sessionTokenHash) {
      return json({ error: 'Session sign-in required to manage API tokens' }, { status: 403 });
    }
    const db = getDb();
    revokeApiToken(db, locals.user.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
