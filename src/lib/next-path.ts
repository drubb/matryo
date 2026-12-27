const BASE = 'https://matryo.invalid';

/** The path to open after signing in. Anything that is not a page of Matryo leads to Home. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value?.startsWith('/')) return '/';
  try {
    // Browsers read `//host`, `/\host`, and tabs in between as an address on another site
    const url = new URL(value, BASE);
    if (url.origin !== BASE || /^\/(?:login|api)(?:\/|$)/.test(url.pathname)) return '/';
    return url.pathname.startsWith('//') ? '/' : `${url.pathname}${url.search}`;
  } catch {
    return '/';
  }
}

/** Address of the sign-in page that continues with a path afterwards. */
export function loginHref(path: string): string {
  const next = safeNextPath(path);
  return next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
}
