import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { getBoardTree, listFavorites } from '#lib/server/boards.js';
import { listLabels } from '#lib/server/labels.js';
import { countTrash } from '#lib/server/trash.js';
import { listTemplates } from '#lib/server/templates.js';
import { getPublicSettings } from '#lib/server/settings.js';
import { getApiTokenStatus } from '#lib/server/auth.js';

export const load: LayoutServerLoad = ({ locals }) => {
  if (!locals.user) {
    throw redirect(303, '/login');
  }
  const db = getDb();
  return {
    user: locals.user,
    boardTree: getBoardTree(db),
    favorites: listFavorites(db),
    templates: listTemplates(db),
    labels: listLabels(db),
    trashCount: countTrash(db),
    settings: getPublicSettings(db),
    apiTokenStatus: getApiTokenStatus(db),
  };
};
