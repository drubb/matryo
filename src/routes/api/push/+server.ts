import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireSession } from '#lib/server/http.js';
import { listPushDevices, pushPublicKey } from '#lib/server/push.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireSession(locals);
    const db = getDb();
    return json({
      publicKey: pushPublicKey(db),
      devices: listPushDevices(db, user, locals.sessionTokenHash),
    });
  } catch (err) {
    return handleError(err);
  }
};
