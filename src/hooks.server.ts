import { json, redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { getDb } from '#lib/server/db.js';
import {
  ensureSetupCode,
  getSessionUser,
  getUserByApiToken,
  SESSION_COOKIE_NAME,
} from '#lib/server/auth.js';
import { withEventSource } from '#lib/server/events.js';
import { schedulePreviewImageBackfill } from '#lib/server/preview-images.js';
import { scheduleBackups } from '#lib/server/scheduled-backups.js';
import { scheduleSiteIconCleanup } from '#lib/server/site-icons.js';
import { scheduleUploadCleanup } from '#lib/server/uploads.js';

const PUBLIC_API_PATHS = new Set([
  '/api/auth/status',
  '/api/auth/setup',
  '/api/auth/login',
  '/api/auth/invite',
  '/api/auth/reset',
]);
const PUBLIC_PAGES = /^\/(?:login|favicon\.svg|(?:invite|reset)\/[^/]+)$/;
// API tokens live in the browser extension, so they only reach what the extension needs.
const API_TOKEN_ROUTES: Array<[method: string, path: RegExp]> = [
  ['GET', /^\/api\/boards\/[^/]+$/], // board details and /api/boards/tree
  ['GET', /^\/api\/entries\/find-link$/],
  ['POST', /^\/api\/columns\/[^/]+\/entries$/],
  ['PATCH', /^\/api\/entries\/[^/]+$/],
];
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LARGE_BODY_PATHS = new Set(['/api/uploads', '/api/import']);
const DEFAULT_MAX_API_BODY_BYTES = 1024 * 1024; // 1 MB cap for standard API endpoints

if (process.env.NODE_ENV === 'production' && !process.env.ORIGIN?.trim()) {
  console.warn(
    '[matryo] ORIGIN environment variable is not set. Set ORIGIN (e.g. https://your-domain.example or http://localhost:3000) so CSRF/origin checks work properly, especially over plain HTTP.',
  );
}

function applySecurityHeaders(response: Response): Response {
  const headers = response.headers;
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (!headers.has('X-Frame-Options')) {
    headers.set('X-Frame-Options', 'SAMEORIGIN');
  }
  // Keeps instances out of search engines. A robots.txt that blocks crawlers would hide this header.
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

function extractBearerToken(header: string | null): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || undefined;
}

/** Runs when the server starts, so backups do not wait for the first request. */
export const init: ServerInit = () => scheduleBackups();

export const handle: Handle = async ({ event, resolve }) => {
  const db = getDb();
  scheduleUploadCleanup(db);
  schedulePreviewImageBackfill(db);
  scheduleSiteIconCleanup(db);
  ensureSetupCode(db);
  const rawToken = event.cookies.get(SESSION_COOKIE_NAME);
  const session = getSessionUser(db, rawToken);

  const { pathname } = event.url;

  event.locals.user = session?.user ?? null;
  event.locals.sessionTokenHash = session?.tokenHash ?? null;

  // Accept Authorization: Bearer <token> on /api/* routes (e.g. browser extension)
  if (!event.locals.user && pathname.startsWith('/api/')) {
    const bearerToken = extractBearerToken(event.request.headers.get('authorization'));
    const tokenUser = getUserByApiToken(db, bearerToken);
    if (tokenUser) {
      const method = event.request.method;
      const allowed =
        PUBLIC_API_PATHS.has(pathname) ||
        API_TOKEN_ROUTES.some(([m, path]) => m === method && path.test(pathname));
      if (!allowed) {
        return applySecurityHeaders(
          json({ error: 'API tokens cannot be used for this request' }, { status: 403 }),
        );
      }
      event.locals.user = tokenUser;
    }
  }

  // Extra Origin check for mutating JSON API requests (allow unpacked Chrome extension)
  if (pathname.startsWith('/api/') && MUTATING_METHODS.has(event.request.method)) {
    const origin = event.request.headers.get('origin');
    if (origin && origin !== event.url.origin && !origin.startsWith('chrome-extension://')) {
      return applySecurityHeaders(
        json({ error: 'Forbidden cross-origin request' }, { status: 403 }),
      );
    }
    if (!LARGE_BODY_PATHS.has(pathname)) {
      const rawLen = event.request.headers.get('content-length');
      if (rawLen) {
        const contentLength = Number(rawLen);
        if (Number.isFinite(contentLength) && contentLength > DEFAULT_MAX_API_BODY_BYTES) {
          return applySecurityHeaders(
            json({ error: 'Request body exceeds the 1 MB limit' }, { status: 413 }),
          );
        }
      }
    }
  }

  // Protect API routes
  if (pathname.startsWith('/api/') && !PUBLIC_API_PATHS.has(pathname)) {
    if (!event.locals.user) {
      return applySecurityHeaders(json({ error: 'Authentication required' }, { status: 401 }));
    }
  }

  // Account management, on top of the check in each handler
  if (pathname.startsWith('/api/admin/') && event.locals.user?.role !== 'admin') {
    return applySecurityHeaders(
      json({ error: 'Only admins can manage accounts' }, { status: 403 }),
    );
  }

  // Redirect unauthenticated page requests to /login
  if (!pathname.startsWith('/api/') && !PUBLIC_PAGES.test(pathname) && !event.locals.user) {
    throw redirect(303, '/login');
  }

  const client = event.request.headers.get('x-matryo-client');
  return applySecurityHeaders(await withEventSource(client, () => resolve(event)));
};
