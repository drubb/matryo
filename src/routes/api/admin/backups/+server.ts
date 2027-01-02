import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getBackupOverview, startBackup } from '#lib/server/backups.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireFirstAdmin } from '#lib/server/http.js';

export const GET: RequestHandler = async ({ locals }) => {
  try {
    requireFirstAdmin(locals);
    return json(await getBackupOverview(getDb()));
  } catch (err) {
    return handleError(err);
  }
};

/** Only starts a backup, since it can take longer than a request may. */
export const POST: RequestHandler = ({ locals }) => {
  try {
    requireFirstAdmin(locals);
    return json(startBackup(), { status: 202 });
  } catch (err) {
    return handleError(err);
  }
};
