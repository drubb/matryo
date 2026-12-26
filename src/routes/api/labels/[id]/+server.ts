import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { updateLabelSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody } from '#lib/server/http.js';
import { deleteLabel, updateLabel } from '#lib/server/labels.js';

export const PATCH: RequestHandler = async ({ params, request }) => {
  try {
    const body = await parseBody(request, updateLabelSchema);
    return json(updateLabel(getDb(), params.id, body));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params }) => {
  try {
    deleteLabel(getDb(), params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
