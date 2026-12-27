import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/http.js';

export const load: PageServerLoad = ({ locals }) => {
  if (requireUser(locals).role !== 'admin') redirect(303, '/settings');
};
