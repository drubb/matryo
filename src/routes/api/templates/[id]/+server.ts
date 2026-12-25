import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { deleteTemplate } from '#lib/server/templates.js';
import { handleError } from '#lib/server/http.js';

export const DELETE: RequestHandler = ({ params }) => {
  try {
    const db = getDb();
    deleteTemplate(db, params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
