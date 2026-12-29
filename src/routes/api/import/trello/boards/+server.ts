import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { trelloBoardsSchema } from '#lib/server/schemas.js';
import { listTrelloBoards, trelloAccess } from '#lib/server/trello.js';

/** Not a GET request, since the token must not become part of an address. */
export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    requireSession(locals);
    const { token } = await parseBody(request, trelloBoardsSchema);
    return json({ boards: await listTrelloBoards(trelloAccess(getDb(), token)) });
  } catch (err) {
    return handleError(err);
  }
};
