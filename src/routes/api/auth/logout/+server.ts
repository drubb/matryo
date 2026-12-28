import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { clearSessionCookie, deleteSessionByHash } from '#lib/server/auth.js';

export const POST: RequestHandler = ({ locals, cookies }) => {
  const db = getDb();
  deleteSessionByHash(db, locals.sessionTokenHash);
  clearSessionCookie(cookies);
  // Browsers keep images for a year, and the next person on this device must not see them
  return json({ ok: true }, { headers: { 'Clear-Site-Data': '"cache"' } });
};
