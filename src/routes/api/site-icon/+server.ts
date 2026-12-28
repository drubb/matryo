import type { RequestHandler } from './$types';
import { sendSiteIcon } from '#lib/server/file-responses.js';
import { siteOrigin } from '#lib/server/site-icons.js';

export const GET: RequestHandler = ({ url }) => {
  const origin = siteOrigin(url.searchParams.get('origin') ?? '');
  if (!origin) return new Response('Invalid origin', { status: 400 });
  return sendSiteIcon(origin, { allowRedirect: true });
};
