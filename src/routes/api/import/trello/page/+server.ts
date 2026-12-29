import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { trelloPageSchema } from '#lib/server/schemas.js';
import { readTrelloPage, trelloAccess } from '#lib/server/trello.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    requireSession(locals);
    const { token, ...page } = await parseBody(request, trelloPageSchema);
    return json(await readTrelloPage(trelloAccess(getDb(), token), page));
  } catch (err) {
    return handleError(err);
  }
};
