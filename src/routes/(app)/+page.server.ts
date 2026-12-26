import type { PageServerLoad } from './$types';
import { requireUser } from '#lib/server/http.js';
import { ROOT_BOARD_ID } from '#lib/server/access.js';
import { getDb } from '#lib/server/db.js';
import { getBoardDetail } from '#lib/server/boards.js';

export const load: PageServerLoad = ({ depends, locals }) => {
  const user = requireUser(locals);
  depends('matryo:board');
  const db = getDb();
  return {
    boardDetail: getBoardDetail(db, user, ROOT_BOARD_ID, { compact: true }),
  };
};
