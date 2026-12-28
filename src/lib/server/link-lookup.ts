// Finds links that are saved already, even if their addresses are written differently.
import type { DatabaseSync } from 'node:sqlite';
import type { DuplicateLinkMatch } from '#lib/types.js';
import { stripQueryParams } from '#lib/url.js';
import { toApiId, VISIBLE_BOARDS, visibleBoardsParams, type Actor } from './access.js';
import { locationOf } from './board-path.js';

/** Makes addresses comparable that lead to the same page. */
export function normalizeUrlForLookup(rawUrl: string): string {
  const stripped = stripQueryParams(rawUrl);
  try {
    const u = new URL(stripped);
    u.hash = '';
    if (u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, '');
    }
    return u.toString();
  } catch {
    return stripped;
  }
}

export function findLinksByUrl(
  db: DatabaseSync,
  actor: Actor,
  rawUrl: string,
): DuplicateLinkMatch[] {
  const targetNorm = normalizeUrlForLookup(rawUrl);
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.id, e.title, e.url, c.board_id, c.title AS col_title
       FROM entries e
       JOIN columns c ON c.id = e.column_id
       WHERE c.board_id IN (SELECT id FROM visible_boards)
         AND e.type = 'link' AND e.url IS NOT NULL`,
    )
    .all(...visibleBoardsParams(actor)) as Array<{
    id: string;
    title: string;
    url: string;
    board_id: string;
    col_title: string;
  }>;

  const matches: DuplicateLinkMatch[] = [];
  for (const r of rows) {
    if (r.url === rawUrl || normalizeUrlForLookup(r.url) === targetNorm) {
      matches.push({
        id: r.id,
        title: r.title,
        url: r.url,
        boardId: toApiId(actor, r.board_id),
        location: locationOf(db, actor, r.board_id, r.col_title),
      });
    }
  }
  return matches;
}
