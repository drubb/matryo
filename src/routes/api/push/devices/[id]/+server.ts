import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireSession } from '#lib/server/http.js';
import { listPushDevices, removePushDevice } from '#lib/server/push.js';

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    const user = requireSession(locals);
    const db = getDb();
    removePushDevice(db, user, params.id);
    return json({ devices: listPushDevices(db, user, locals.sessionTokenHash) });
  } catch (err) {
    return handleError(err);
  }
};
