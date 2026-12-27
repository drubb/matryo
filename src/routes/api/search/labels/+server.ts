import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { listUsedLabels } from '#lib/server/labels.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    return json({ labels: listUsedLabels(getDb(), requireUser(locals)) });
  } catch (err) {
    return handleError(err);
  }
};
