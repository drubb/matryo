import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createColumnSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { createColumn } from '#lib/server/boards.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ params, request }) => {
  try {
    const body = await parseBody(request, createColumnSchema);
    const db = getDb();
    const column = createColumn(db, params.boardId, body.title);
    return json(column, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
