import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { hasAnyUser } from '#lib/server/auth.js';

export const load: PageServerLoad = ({ locals }) => {
  if (locals.user) {
    throw redirect(303, '/');
  }
  const db = getDb();
  return {
    needsSetup: !hasAnyUser(db),
  };
};
