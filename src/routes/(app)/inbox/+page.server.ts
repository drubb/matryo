import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { requireUser } from '#lib/server/http.js';
import { INBOX_PAGE_SIZE, listInbox } from '#lib/server/inbox.js';

const MAX_ITEMS = 1000;

export const load: PageServerLoad = ({ depends, locals, url }) => {
  const user = requireUser(locals);
  depends('matryo:inbox');
  const wanted = Math.trunc(Number(url.searchParams.get('show'))) || INBOX_PAGE_SIZE;
  const limit = Math.min(Math.max(wanted, INBOX_PAGE_SIZE), MAX_ITEMS);
  const { items, hasMore } = listInbox(getDb(), user, limit);
  return { items, next: hasMore && limit < MAX_ITEMS ? limit + INBOX_PAGE_SIZE : null };
};
