import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateSettingsSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { getPublicSettings, updateSettings } from '#lib/server/settings.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const GET: RequestHandler = () => {
  try {
    const db = getDb();
    return json(getPublicSettings(db));
  } catch (err) {
    return handleError(err);
  }
};

export const PATCH: RequestHandler = async ({ request }) => {
  try {
    const body = await parseBody(request, updateSettingsSchema);
    const db = getDb();
    return json(updateSettings(db, body));
  } catch (err) {
    return handleError(err);
  }
};
