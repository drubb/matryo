import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { previewLinkSchema } from '#lib/server/schemas.js';
import { fetchLinkPreview } from '#lib/server/link-preview.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await parseBody(request, previewLinkSchema);
    const preview = await fetchLinkPreview(body.url);
    return json(preview);
  } catch (err) {
    return handleError(err);
  }
};
