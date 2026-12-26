import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { findLink } from '#lib/server/links.js';

export const load: PageServerLoad = ({ params, setHeaders }) => {
  // The address works like a password, so it must not reach other sites or caches.
  setHeaders({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
  return { valid: findLink(getDb(), 'invite', params.token) !== null };
};
