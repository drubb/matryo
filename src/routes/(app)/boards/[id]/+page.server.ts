import { m } from '#lib/paraglide/messages.js';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/http.js';
import { getDb } from '#lib/server/db.js';
import { DomainError, getBoardDetail } from '#lib/server/boards.js';

export const load: PageServerLoad = ({ params, depends, locals }) => {
  const user = requireUser(locals);
  depends('matryo:board');
  const db = getDb();
  try {
    return {
      boardDetail: getBoardDetail(db, user, params.id, { compact: true }),
    };
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) {
      throw error(404, m.board_not_found());
    }
    throw err;
  }
};
