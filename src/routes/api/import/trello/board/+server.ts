import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { trelloBoardSchema } from '#lib/server/schemas.js';
import { readTrelloBoard, trelloAccess } from '#lib/server/trello.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    requireSession(locals);
    const { token, boardId } = await parseBody(request, trelloBoardSchema);
    return json(await readTrelloBoard(trelloAccess(getDb(), token), boardId));
  } catch (err) {
    return handleError(err);
  }
};
