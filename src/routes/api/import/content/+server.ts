import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { importContent } from '#lib/server/import-content.js';
import { importSchema } from '#lib/server/schemas.js';

const MAX_BYTES = 64 * 1024 * 1024;

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireSession(locals);
    const input = await parseBody(request, importSchema, MAX_BYTES);
    return json(importContent(getDb(), user, input), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
