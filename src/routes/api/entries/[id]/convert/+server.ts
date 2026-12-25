import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { convertContainerSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { convertContainer } from '#lib/server/boards.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ params, request }) => {
  try {
    const body = await parseBody(request, convertContainerSchema);
    const db = getDb();
    const detail = convertContainer(db, params.id, body);
    return json(detail);
  } catch (err) {
    return handleError(err);
  }
};
