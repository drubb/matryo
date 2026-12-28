import { m } from '#lib/paraglide/messages.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateAccountSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import {
  clearFailedLogins,
  isLoginRateLimited,
  recordFailedLogin,
  updateUserAccount,
} from '#lib/server/auth.js';
import { DomainError } from '#lib/server/errors.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';

export const PATCH: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const rateKey = `account:${user.id}`;
    if (isLoginRateLimited(rateKey)) {
      return json({ error: m.too_many_failed_password_attempts_please_wait() }, { status: 429 });
    }

    const body = await parseBody(request, updateAccountSchema);
    const db = getDb();

    // Counts before the password is checked, since checks of parallel requests overlap.
    recordFailedLogin(rateKey);
    try {
      const updated = await updateUserAccount(
        db,
        user.id,
        body.currentPassword,
        {
          username: body.username,
          displayName: body.displayName,
          newPassword: body.newPassword,
          revokeApiTokens: body.revokeApiTokens,
        },
        locals.sessionTokenHash,
      );
      clearFailedLogins(rateKey);
      return json({ username: updated.username, displayName: updated.displayName });
    } catch (err) {
      // Any other error means that the password was right.
      if (!(err instanceof DomainError && err.status === 403)) clearFailedLogins(rateKey);
      throw err;
    }
  } catch (err) {
    return handleError(err);
  }
};
