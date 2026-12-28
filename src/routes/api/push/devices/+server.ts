import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { addPushDevice, listPushDevices } from '#lib/server/push.js';
import { addPushDeviceSchema } from '#lib/server/schemas.js';

/** Turns on push messages for the browser that sends this. */
export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const input = await parseBody(request, addPushDeviceSchema);
    const db = getDb();
    const userAgent = request.headers.get('user-agent') ?? '';
    await addPushDevice(db, user, locals.sessionTokenHash!, { ...input, userAgent });
    return json({ devices: listPushDevices(db, user, locals.sessionTokenHash) }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
