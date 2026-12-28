import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runBulkAction } from '#lib/server/bulk.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { bulkSchema } from '#lib/server/schemas.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireUser(locals);
    return json(runBulkAction(getDb(), user, await parseBody(request, bulkSchema)));
  } catch (err) {
    return handleError(err);
  }
};
