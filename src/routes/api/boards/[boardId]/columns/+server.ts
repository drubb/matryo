import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createColumnSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { createColumn } from '#lib/server/columns.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, createColumnSchema);
    const db = getDb();
    const column = createColumn(db, user, params.boardId, body.title);
    return json(column, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
