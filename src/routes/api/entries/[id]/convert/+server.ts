import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { convertContainerSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { convertContainer } from '#lib/server/boards.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, convertContainerSchema);
    const db = getDb();
    const detail = convertContainer(db, user, params.id, body);
    return json(detail);
  } catch (err) {
    return handleError(err);
  }
};
