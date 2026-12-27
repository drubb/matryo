import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { duplicateEntry } from '#lib/server/boards.js';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';

/** Adds a copy of the entry with everything inside it right below the original. */
export const POST: RequestHandler = ({ params, locals }) => {
  try {
    return json(duplicateEntry(getDb(), requireUser(locals), params.id), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
