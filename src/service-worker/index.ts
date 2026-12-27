import { version } from '$app/env';
import { self } from '$app/service-worker';

// Only files that are the same for everyone may be cached: never pages, API responses, or uploads.
// They would stay on the device after signing out.
const CACHE_PREFIX = 'matryo-';
const CACHE = `${CACHE_PREFIX}${version}`;
const OFFLINE_PAGE = '/offline.html';
/** The names contain a hash of the content, so a page never gets such a file from another version. */
const IMMUTABLE_FILES = '/_app/immutable/';
/** Opened by the share menu of the device, see `share_target` in the manifest. */
const SHARE_PAGE = '/share';
/** Reverse proxies answer with these while Matryo is not running. */
const UNREACHABLE = new Set([502, 503, 504]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.add(new Request(OFFLINE_PAGE, { cache: 'reload' }));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      const outdated = names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE);
      await Promise.all(outdated.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === SHARE_PAGE && url.search) {
    // What comes after the `#` is not part of the request, so the text stays out of the server's logs
    event.respondWith(Response.redirect(`${SHARE_PAGE}#${url.search.slice(1)}`, 303));
  } else if (request.mode === 'navigate') event.respondWith(loadPage(request));
  else if (url.pathname.startsWith(IMMUTABLE_FILES)) event.respondWith(loadFile(request));
});

async function loadPage(request: Request): Promise<Response> {
  let response: Response | undefined;
  try {
    response = await fetch(request);
    if (!UNREACHABLE.has(response.status)) return response;
  } catch {
    // The server cannot be reached.
  }
  return (await caches.match(OFFLINE_PAGE)) ?? response ?? Response.error();
}

async function loadFile(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  // A full disk must not keep the file from being used.
  if (response.ok) await cache.put(request, response.clone()).catch(() => {});
  return response;
}
