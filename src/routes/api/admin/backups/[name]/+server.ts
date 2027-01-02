import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { deleteBackup } from '#lib/server/backups.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireFirstAdmin } from '#lib/server/http.js';

export const DELETE: RequestHandler = async ({ params, locals }) => {
  try {
    requireFirstAdmin(locals);
    await deleteBackup(getDb(), params.name);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
