import { json, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { getDb } from '#lib/server/db.js';
import { getSessionUser, getUserByApiToken, SESSION_COOKIE_NAME } from '#lib/server/auth.js';

const PUBLIC_API_PATHS = new Set(['/api/auth/status', '/api/auth/setup', '/api/auth/login']);
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function extractBearerToken(header: string | null): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || undefined;
}

export const handle: Handle = async ({ event, resolve }) => {
  const db = getDb();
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
      event.locals.user = tokenUser;
    }
  }

  // Extra Origin check for mutating JSON API requests (allow unpacked Chrome extension)
  if (pathname.startsWith('/api/') && MUTATING_METHODS.has(event.request.method)) {
    const origin = event.request.headers.get('origin');
    if (origin && origin !== event.url.origin && !origin.startsWith('chrome-extension://')) {
      return json({ error: 'Forbidden cross-origin request' }, { status: 403 });
    }
  }

  // Protect API routes
  if (pathname.startsWith('/api/') && !PUBLIC_API_PATHS.has(pathname)) {
    if (!event.locals.user) {
      return json({ error: 'Authentication required' }, { status: 401 });
    }
  }

  // Redirect unauthenticated page requests to /login
  const isPublicPage = pathname === '/login' || pathname === '/favicon.svg';
  if (!pathname.startsWith('/api/') && !isPublicPage && !event.locals.user) {
    throw redirect(303, '/login');
  }

  return resolve(event);
};
