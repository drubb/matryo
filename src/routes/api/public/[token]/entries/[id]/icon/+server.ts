import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { notFound, sendSiteIcon } from '#lib/server/file-responses.js';
import { handleError } from '#lib/server/http.js';
import { getPublicSiteOrigin } from '#lib/server/public-boards.js';

export const GET: RequestHandler = async ({ params }) => {
  try {
    const origin = getPublicSiteOrigin(getDb(), params.token, params.id);
    // Visitors are hardly ever in the same private network
    return origin ? await sendSiteIcon(origin, { allowRedirect: false }) : notFound();
  } catch (err) {
    return handleError(err);
  }
};
