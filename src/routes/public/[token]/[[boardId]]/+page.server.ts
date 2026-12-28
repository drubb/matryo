import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requirePublicLink } from '#lib/server/access.js';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { publicVersion } from '#lib/server/events.js';
import { getPublicBoard } from '#lib/server/public-boards.js';
import { readPublicVoter } from '#lib/server/visitor-votes.js';

export const load: PageServerLoad = ({
  params: { token, boardId },
  setHeaders,
  cookies,
  locals,
}) => {
  // Everyone who knows the address can open the board, so it must not reach other sites or caches.
  setHeaders({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
  const db = getDb();
  try {
    return {
      token,
      liveVersion: publicVersion(requirePublicLink(db, token)),
      detail: getPublicBoard(db, token, boardId, readPublicVoter(cookies, locals)),
    };
  } catch (err) {
    if (err instanceof DomainError) throw error(err.status, err.message);
    throw err;
  }
};
