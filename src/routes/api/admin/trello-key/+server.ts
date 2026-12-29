import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireAdmin } from '#lib/server/http.js';
import { trelloKeySchema } from '#lib/server/schemas.js';
import { setTrelloApiKey } from '#lib/server/trello.js';

export const PUT: RequestHandler = async ({ request, locals }) => {
  try {
    requireAdmin(locals);
    const { key } = await parseBody(request, trelloKeySchema);
    setTrelloApiKey(getDb(), key);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
