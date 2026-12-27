import type { PageServerLoad } from './$types';
import { listApiTokens } from '#lib/server/auth.js';
import { getDb } from '#lib/server/db.js';
import { requireUser } from '#lib/server/http.js';

export const load: PageServerLoad = ({ locals }) => ({
  hasApiTokens: listApiTokens(getDb(), requireUser(locals).id).length > 0,
});
