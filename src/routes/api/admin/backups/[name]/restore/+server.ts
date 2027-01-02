import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { confirmPassword, limitPasswordAttempts } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireFirstAdmin } from '#lib/server/http.js';
import { startRestore } from '#lib/server/restore.js';
import { restoreBackupSchema } from '#lib/server/schemas.js';

/** Only starts to restore the backup, since it can take longer than a request may. */
export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const { id } = requireFirstAdmin(locals);
    const { currentPassword, ...options } = await parseBody(request, restoreBackupSchema);
    const db = getDb();
    await limitPasswordAttempts(id, () => confirmPassword(db, id, currentPassword));
    const admin = { id, sessionHash: locals.sessionTokenHash! };
    return json(await startRestore(db, admin, params.name, options), { status: 202 });
  } catch (err) {
    return handleError(err);
  }
};
