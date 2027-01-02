import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { requireUser } from '#lib/server/http.js';
import { countResetData } from '#lib/server/reset.js';

export const load: PageServerLoad = ({ locals }) => {
  if (!requireUser(locals).isFirstAdmin) redirect(303, '/settings');
  return { counts: countResetData(getDb()) };
};
