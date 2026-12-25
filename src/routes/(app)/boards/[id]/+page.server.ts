import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { DomainError, getBoardDetail } from '#lib/server/boards.js';

export const load: PageServerLoad = ({ params }) => {
  const db = getDb();
  try {
    return {
      boardDetail: getBoardDetail(db, params.id),
    };
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) {
      throw error(404, 'Board not found');
    }
    throw err;
  }
};
