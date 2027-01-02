import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateAccountSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { limitPasswordAttempts, updateUserAccount } from '#lib/server/auth.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';

export const PATCH: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const { currentPassword, ...patch } = await parseBody(request, updateAccountSchema);
    const updated = await limitPasswordAttempts(user.id, () =>
      updateUserAccount(getDb(), user.id, currentPassword, patch, locals.sessionTokenHash),
    );
    return json({ username: updated.username, displayName: updated.displayName });
  } catch (err) {
    return handleError(err);
  }
};
