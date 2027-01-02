import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/http.js';

/** The page asks the API for the backups, since it has to do that again while one is being saved. */
export const load: PageServerLoad = ({ locals }) => {
  if (!requireUser(locals).isFirstAdmin) redirect(303, '/settings');
};
