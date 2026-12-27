import { m } from '#lib/paraglide/messages.js';
import { goto } from '$app/navigation';
import { loginHref } from './next-path.js';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

/** The user answered a question with "Cancel", so nothing went wrong. */
export class CancelledError extends Error {}

/** Tells the server which tab a change comes from. Not secret, so it needs no strong randomness. */
export const CLIENT_ID = Math.random().toString(36).slice(2);

let openWrites = 0;

/** Whether a change is on its way to the server. */
export function isWriting(): boolean {
  return openWrites > 0;
}

export async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const isWrite = options.method !== undefined && options.method !== 'GET';
  if (isWrite) {
    headers.set('X-Matryo-Client', CLIENT_ID);
    openWrites += 1;
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  }).finally(() => {
    if (isWrite) openWrites -= 1;
  });

  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    await goto(loginHref(location.pathname + location.search) + location.hash);
    throw new ApiError(401, m.session_expired());
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data === 'object' && data && 'error' in data && typeof data.error === 'string'
        ? data.error
        : m.request_failed({ status: res.status });
    throw new ApiError(res.status, message);
  }
  return data as T;
}
