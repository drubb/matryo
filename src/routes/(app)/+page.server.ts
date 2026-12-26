import type { PageServerLoad } from './$types';
import { getDb, ROOT_BOARD_ID } from '#lib/server/db.js';
import { getBoardDetail } from '#lib/server/boards.js';

export const load: PageServerLoad = ({ depends }) => {
  depends('matryo:board');
  const db = getDb();
  return {
    boardDetail: getBoardDetail(db, ROOT_BOARD_ID, { compact: true }),
  };
};
