import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { trelloFileSchema } from '#lib/server/schemas.js';
import { storeTrelloFile } from '#lib/server/trello.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const input = await parseBody(request, trelloFileSchema);
    return json(await storeTrelloFile(getDb(), user, input));
  } catch (err) {
    return handleError(err);
  }
};
