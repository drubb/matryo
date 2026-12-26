import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createLabelSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody } from '#lib/server/http.js';
import { createLabel, listLabels } from '#lib/server/labels.js';

export const GET: RequestHandler = () => {
  try {
    return json({ labels: listLabels(getDb()) });
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await parseBody(request, createLabelSchema);
    return json(createLabel(getDb(), body), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
