import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { importWorkspace } from '#lib/server/export.js';
import { handleError } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    if (!locals.user || !locals.sessionTokenHash) {
      return json({ error: 'Session sign-in required to import workspace data' }, { status: 403 });
    }
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return json({ error: 'Invalid JSON file' }, { status: 400 });
    }
    const db = getDb();
    const summary = importWorkspace(db, raw);
    return json({ ok: true, ...summary });
  } catch (err) {
    return handleError(err);
  }
};
