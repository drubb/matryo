import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError } from '#lib/server/http.js';
import { getPublicEntry } from '#lib/server/public-boards.js';

export const GET: RequestHandler = ({ params }) => {
  try {
    return json(getPublicEntry(getDb(), params.token, params.id), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return handleError(err);
  }
};
