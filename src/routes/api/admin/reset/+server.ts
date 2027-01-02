import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { confirmPassword, limitPasswordAttempts } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireAdmin } from '#lib/server/http.js';
import { requireFirstAdmin, resetInstance } from '#lib/server/reset.js';
import { resetInstanceSchema } from '#lib/server/schemas.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireAdmin(locals);
    requireFirstAdmin(user);
    const { currentPassword, ...options } = await parseBody(request, resetInstanceSchema);
    const db = getDb();
    await limitPasswordAttempts(user.id, () => confirmPassword(db, user.id, currentPassword));
    const result = await resetInstance(db, user, options);
    // Browsers keep images for a year
    return json(result, { headers: { 'Clear-Site-Data': '"cache"' } });
  } catch (err) {
    return handleError(err);
  }
};
