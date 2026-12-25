import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateAccountSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import {
  clearFailedLogins,
  isLoginRateLimited,
  recordFailedLogin,
  updateUserAccount,
} from '#lib/server/auth.js';
import { DomainError } from '#lib/server/boards.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const PATCH: RequestHandler = async ({ request, locals, getClientAddress }) => {
  try {
    if (!locals.user) {
      return json({ error: 'Unauthorized' }, { status: 401 });
    }

    const clientIp = getClientAddress();
    const rateKey = `account:${clientIp}`;
    if (isLoginRateLimited(rateKey)) {
      return json(
        { error: 'Too many failed password attempts. Please wait a few minutes.' },
        { status: 429 },
      );
    }

    const body = await parseBody(request, updateAccountSchema);
    const db = getDb();

    try {
      const updated = updateUserAccount(
        db,
        locals.user.id,
        body.currentPassword,
        {
          username: body.username,
          newPassword: body.newPassword,
          revokeApiToken: body.revokeApiToken,
        },
        locals.sessionTokenHash,
      );
      clearFailedLogins(rateKey);
      return json({ username: updated.username });
    } catch (err) {
      if (err instanceof DomainError && err.status === 403) {
        recordFailedLogin(rateKey);
      }
      throw err;
    }
  } catch (err) {
    return handleError(err);
  }
};
