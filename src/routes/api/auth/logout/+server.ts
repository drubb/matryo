import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { clearSessionCookie, deleteSessionByHash } from '#lib/server/auth.js';

export const POST: RequestHandler = ({ locals, cookies }) => {
  const db = getDb();
  deleteSessionByHash(db, locals.sessionTokenHash);
  clearSessionCookie(cookies);
  return json({ ok: true });
};
