import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireSession } from '#lib/server/http.js';
import { getPublicLink, revokePublicLink, setPublicLink } from '#lib/server/public-links.js';
import { setPublicLinkSchema } from '#lib/server/schemas.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    return json(getPublicLink(getDb(), requireSession(locals), params.id));
  } catch (err) {
    return handleError(err);
  }
};

export const PUT: RequestHandler = async ({ params, request, locals }) => {
  try {
    const user = requireSession(locals);
    const input = await parseBody(request, setPublicLinkSchema);
    return json(setPublicLink(getDb(), user, params.id, input));
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    revokePublicLink(getDb(), requireSession(locals), params.id);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
