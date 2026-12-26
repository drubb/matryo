import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, requireAdmin } from '#lib/server/http.js';
import { listInvites } from '#lib/server/links.js';
import { listUsers } from '#lib/server/users.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    requireAdmin(locals);
    const db = getDb();
    return json({ users: listUsers(db), invites: listInvites(db) });
  } catch (err) {
    return handleError(err);
  }
};
