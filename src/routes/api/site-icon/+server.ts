import type { RequestHandler } from './$types';
import { getSiteIcon, siteOrigin } from '#lib/server/site-icons.js';

// Browsers allow few parallel requests per server, so a slow site must not hold one for long.
// The download continues in the background and the icon shows up on the next visit.
const MAX_WAIT_MS = 3000;

function noIcon(cacheControl: string): Response {
  return new Response('Not found', { status: 404, headers: { 'Cache-Control': cacheControl } });
}

export const GET: RequestHandler = async ({ url }) => {
  const origin = siteOrigin(url.searchParams.get('origin') ?? '');
  if (!origin) return new Response('Invalid origin', { status: 400 });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), MAX_WAIT_MS);
  });
  const icon = await Promise.race([getSiteIcon(origin), timeout]);
  clearTimeout(timer);

  if (!icon) return noIcon('no-store');
  if (icon.kind === 'none') return noIcon('private, max-age=3600');
  if (icon.kind === 'private') {
    return new Response(null, {
      status: 307,
      headers: {
        Location: `${origin}/favicon.ico`,
        'Cache-Control': 'private, max-age=3600',
        'Referrer-Policy': 'no-referrer',
      },
    });
  }
  return new Response(icon.bytes as BodyInit, {
    headers: {
      'Content-Type': icon.contentType,
      'Cache-Control': 'private, max-age=604800',
      // SVG can contain scripts. The sandbox keeps them from running if the icon is opened directly.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
