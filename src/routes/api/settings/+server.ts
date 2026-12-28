import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateSettingsSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { getPublicSettings, updateSettings } from '#lib/server/settings.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    return json(getPublicSettings(db, user));
  } catch (err) {
    return handleError(err);
  }
};

export const PATCH: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, updateSettingsSchema);
    const db = getDb();
    return json(updateSettings(db, user, body));
  } catch (err) {
    return handleError(err);
  }
};
