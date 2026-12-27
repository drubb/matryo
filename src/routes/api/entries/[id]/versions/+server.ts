import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireSession } from '#lib/server/http.js';
import { deleteVersions, listVersions } from '#lib/server/versions.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json({ versions: listVersions(getDb(), requireSession(locals), params.id) });
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    deleteVersions(getDb(), requireSession(locals), params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
