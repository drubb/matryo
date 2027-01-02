import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { version } from '../../../package.json';
import { getDb } from '#lib/server/db.js';
import { getBoardTree } from '#lib/server/boards.js';
import { listFavorites } from '#lib/server/favorites.js';
import { countUnread } from '#lib/server/inbox.js';
import { listLabels } from '#lib/server/labels.js';
import { liveVersion } from '#lib/server/events.js';
import { rememberLocale } from '#lib/server/locale.js';
import { countSharedBoards, listPeople } from '#lib/server/members.js';
import { listPublicBoards } from '#lib/server/public-links.js';
import { countTrash } from '#lib/server/trash.js';
import { listTemplates } from '#lib/server/templates.js';
import { getPublicSettings } from '#lib/server/settings.js';

export const load: LayoutServerLoad = ({ locals }) => {
  const user = locals.user;
  if (!user) {
    throw redirect(303, '/login');
  }
  const db = getDb();
  rememberLocale(db, user);
  return {
    // Read first, so the page asks again about everything that changes from here on.
    liveVersion: liveVersion(user.id),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      isFirstAdmin: user.isFirstAdmin,
    },
    boardTree: getBoardTree(db, user),
    favorites: listFavorites(db, user),
    publicBoards: listPublicBoards(db, user),
    templates: listTemplates(db, user),
    labels: listLabels(db, user),
    trashCount: countTrash(db, user),
    sharedBoardCount: countSharedBoards(db, user),
    hasOtherUsers: listPeople(db, user).length > 0,
    unreadCount: countUnread(db, user),
    settings: getPublicSettings(db, user),
    version,
  };
};
