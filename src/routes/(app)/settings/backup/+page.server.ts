import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** The address from before backups got their own page. */
export const load: PageServerLoad = () => {
  redirect(307, '/settings/import-export');
};
