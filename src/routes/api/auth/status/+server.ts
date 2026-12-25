import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { hasAnyUser } from '#lib/server/auth.js';

export const GET: RequestHandler = ({ locals }) => {
  const db = getDb();
  return json({
    needsSetup: !hasAnyUser(db),
    authenticated: locals.user !== null,
    username: locals.user?.username ?? null,
  });
};
