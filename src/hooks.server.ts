import { m } from '#lib/paraglide/messages.js';
import { getFormatLocale } from '#lib/format-locale.js';
import { baseLocale } from '#lib/paraglide/runtime.js';
import { json, redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { scopeAllows } from '#lib/server/api-scopes.js';
import { compressResponse } from '#lib/server/compression.js';
import { getDb } from '#lib/server/db.js';
import {
  ensureSetupCode,
  getSessionUser,
  getUserByApiToken,
  SESSION_COOKIE_NAME,
} from '#lib/server/auth.js';
import { loginHref } from '#lib/next-path.js';
import { withEventSource } from '#lib/server/events.js';
import { formatLocaleOfRequest, localeOfRequest, withLocale } from '#lib/server/locale.js';
import { scheduleImageConversion } from '#lib/server/image-uploads.js';
import { schedulePreviewImageBackfill } from '#lib/server/preview-images.js';
import { scheduleReminders } from '#lib/server/reminders.js';
import { removeRestoreLeftovers } from '#lib/server/restore.js';
import { scheduleBackups } from '#lib/server/scheduled-backups.js';
import { scheduleSiteIconCleanup } from '#lib/server/site-icons.js';
import { scheduleThumbnailCleanup } from '#lib/server/thumbnails.js';
import { scheduleUploadCleanup } from '#lib/server/uploads.js';
import { adoptVisitorVotes, readPublicVoter } from '#lib/server/visitor-votes.js';

type HandleInput = Parameters<Handle>[0];

const PUBLIC_API_PATHS = new Set([
  '/api/auth/status',
  '/api/auth/setup',
  '/api/auth/login',
  '/api/auth/invite',
  '/api/auth/reset',
]);
/** Checks the token in its address itself. */
const CALENDAR_ROUTE = '/api/calendar/[token].ics';
/** Boards with a public link, and what they need. These check the token in their address themselves. */
const PUBLIC_BOARD_ROUTES = /^(?:\/api)?\/public\/\[token\]\//;
const PUBLIC_PAGES = /^\/(?:login|favicon\.svg|(?:invite|reset)\/[^/]+)$/;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** These check the size of what they receive themselves. */
const LARGE_BODY_ROUTES = new Set<string | null>([
  '/api/uploads',
  '/api/import',
  '/api/import/content',
  '/api/entries/[id]/attachments',
]);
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
  // Without a rule, browsers show pages from memory or disk with "Back", even after signing out
  if (!headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'private, no-store');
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

/** Runs when the server starts, so backups and reminders do not wait for the first request. */
export const init: ServerInit = () => {
  void removeRestoreLeftovers();
  scheduleBackups();
  scheduleReminders();
};

export const handle: Handle = ({ event, resolve }) => {
  const db = getDb();
  scheduleUploadCleanup(db);
  schedulePreviewImageBackfill(db);
  scheduleImageConversion(db);
  scheduleSiteIconCleanup(db);
  scheduleThumbnailCleanup();
  ensureSetupCode(db);
  const rawToken = event.cookies.get(SESSION_COOKIE_NAME);
  const session = getSessionUser(db, rawToken);

  // Scripts, AI assistants, and the browser extension get answers in English
  const usesToken = !session && event.request.headers.has('authorization');
  const locale = usesToken ? baseLocale : localeOfRequest(db, session?.user ?? null, event.request);
  const format = usesToken ? baseLocale : formatLocaleOfRequest(event.request, locale);
  return withLocale(
    locale,
    async () => compressResponse(event.request, await respond(event, resolve, db, session)),
    format,
  );
};

async function respond(
  event: HandleInput['event'],
  resolve: HandleInput['resolve'],
  db: ReturnType<typeof getDb>,
  session: ReturnType<typeof getSessionUser>,
): Promise<Response> {
  const { pathname } = event.url;
  const isPublicBoard = PUBLIC_BOARD_ROUTES.test(event.route.id ?? '');
  const isPublicApi =
    PUBLIC_API_PATHS.has(pathname) || event.route.id === CALENDAR_ROUTE || isPublicBoard;

  event.locals.user = session?.user ?? null;
  event.locals.sessionTokenHash = session?.tokenHash ?? null;
  event.locals.tokenScope = null;

  // Accept Authorization: Bearer <token> on /api/* routes (browser extension, scripts)
  if (!event.locals.user && pathname.startsWith('/api/')) {
    const bearerToken = extractBearerToken(event.request.headers.get('authorization'));
    const access = getUserByApiToken(db, bearerToken);
    if (access) {
      const allowed =
        isPublicApi || scopeAllows(access.scope, event.request.method, event.route.id);
      if (!allowed) {
        return applySecurityHeaders(
          json({ error: m.this_api_token_cannot_be_used() }, { status: 403 }),
        );
      }
      event.locals.user = access.user;
      event.locals.tokenScope = access.scope;
    }
  }

  // Extra Origin check for mutating JSON API requests (allow unpacked Chrome extension)
  if (pathname.startsWith('/api/') && MUTATING_METHODS.has(event.request.method)) {
    const origin = event.request.headers.get('origin');
    if (origin && origin !== event.url.origin && !origin.startsWith('chrome-extension://')) {
      return applySecurityHeaders(
        json({ error: m.forbidden_cross_origin_request() }, { status: 403 }),
      );
    }
    if (!LARGE_BODY_ROUTES.has(event.route.id)) {
      const rawLen = event.request.headers.get('content-length');
      if (rawLen) {
        const contentLength = Number(rawLen);
        if (Number.isFinite(contentLength) && contentLength > DEFAULT_MAX_API_BODY_BYTES) {
          return applySecurityHeaders(
            json({ error: m.request_body_exceeds_1_mb() }, { status: 413 }),
          );
        }
      }
    }
  }

  // Protect API routes
  if (pathname.startsWith('/api/') && !isPublicApi) {
    if (!event.locals.user) {
      return applySecurityHeaders(json({ error: m.authentication_required() }, { status: 401 }));
    }
  }

  // Account management, on top of the check in each handler
  if (pathname.startsWith('/api/admin/') && event.locals.user?.role !== 'admin') {
    return applySecurityHeaders(
      json({ error: m.only_admins_can_manage_accounts() }, { status: 403 }),
    );
  }

  // Redirect unauthenticated page requests to /login
  const isPublicPage = isPublicBoard || PUBLIC_PAGES.test(pathname);
  if (!pathname.startsWith('/api/') && !isPublicPage && !event.locals.user) {
    throw redirect(303, loginHref(pathname + event.url.search));
  }

  if (session && !pathname.startsWith('/api/')) {
    adoptVisitorVotes(db, readPublicVoter(event.cookies, event.locals));
  }

  const client = event.request.headers.get('x-matryo-client');
  const transformPageChunk = ({ html }: { html: string }) =>
    html.replace('<html lang="en">', `<html lang="${getFormatLocale()}">`);
  return applySecurityHeaders(
    await withEventSource(client, () => resolve(event, { transformPageChunk })),
  );
}
