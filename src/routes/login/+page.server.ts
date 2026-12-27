import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { safeNextPath } from '#lib/next-path.js';
import { hasAnyUser } from '#lib/server/auth.js';

export const load: PageServerLoad = ({ locals, url }) => {
  const next = safeNextPath(url.searchParams.get('next'));
  if (locals.user) {
    throw redirect(303, next);
  }
  const db = getDb();
  return {
    next,
    needsSetup: !hasAnyUser(db),
  };
};
