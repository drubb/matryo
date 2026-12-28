import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createLabelSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { createLabel, listLabels } from '#lib/server/labels.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireUser(locals);
    return json({ labels: listLabels(getDb(), user) });
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, createLabelSchema);
    return json(createLabel(getDb(), user, body), { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
