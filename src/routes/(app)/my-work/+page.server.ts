import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/http.js';
import { getDb } from '#lib/server/db.js';
import { listWork } from '#lib/server/my-work.js';

export const load: PageServerLoad = ({ depends, locals }) => {
  const user = requireUser(locals);
  depends('matryo:board');
  return { work: listWork(getDb(), user) };
};
