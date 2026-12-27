import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import { personName } from '#lib/people.js';
import type { ActivityDetail, ActivityItem, ActivityKind, EntryType } from '#lib/types.js';
import {
  ANCESTORS,
  audienceOf,
  canAccess,
  requireEntry,
  SUBTREE,
  toApiId,
  type Actor,
} from './access.js';

export const ACTIVITY_RETENTION_DAYS = 90;
const PAGE_SIZE = 50;
/** Repeated edits of an entry by the same person within this time count as one. */
const MERGE_WINDOW = '-10 minutes';

/**
 * Records what somebody did on a board. Boards that nobody else can see have no log, so sharing one
 * later reveals nothing about the time before. IDs are database IDs.
 */
export function logActivity(
  db: DatabaseSync,
  actor: Actor,
  boardId: string,
  kind: ActivityKind,
  subject: { id: string; type: EntryType | 'column'; title: string },
  detail: ActivityDetail = {},
): void {
  if (audienceOf(db, boardId).length < 2) return;
  if (kind === 'edited') {
    const last = db
      .prepare(
        `SELECT id, detail_json FROM activity
         WHERE subject_id = ? AND user_id = ? AND kind = 'edited' AND board_id = ?
           AND created_at > datetime('now', '${MERGE_WINDOW}')
           AND id = (SELECT MAX(id) FROM activity WHERE subject_id = ?)`,
      )
      .get(subject.id, actor.id, boardId, subject.id) as
      { id: number; detail_json: string } | undefined;
    if (last) {
      const before = JSON.parse(last.detail_json) as ActivityDetail;
      const fields = [...new Set([...(before.fields ?? []), ...(detail.fields ?? [])])];
      db.prepare(
        `UPDATE activity SET title = ?, detail_json = ?, created_at = datetime('now') WHERE id = ?`,
      ).run(subject.title, JSON.stringify({ ...before, ...detail, fields }), last.id);
      return;
    }
  }
  db.prepare(
    `INSERT INTO activity (board_id, user_id, kind, subject_id, subject_type, title, detail_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(boardId, actor.id, kind, subject.id, subject.type, subject.title, JSON.stringify(detail));
}

/** Removes the log of everything inside an entry, for example when new people get to see it. */
export function clearActivity(db: DatabaseSync, entryId: string): void {
  db.prepare(`${SUBTREE} DELETE FROM activity WHERE board_id IN (SELECT id FROM subtree)`).run(
    entryId,
  );
}

export function purgeOldActivity(
  db: DatabaseSync,
  retentionDays = ACTIVITY_RETENTION_DAYS,
): number {
  return Number(
    db
      .prepare(`DELETE FROM activity WHERE created_at <= datetime('now', ?)`)
      .run(`-${retentionDays} days`).changes,
  );
}

/**
 * Lists what happened on a board and the boards inside it, newest first. Members only see what
 * happened since they got access.
 */
export function listActivity(
  db: DatabaseSync,
  actor: Actor,
  apiBoardId: string,
  before: number | null = null,
): { items: ActivityItem[]; hasMore: boolean } {
  const boardId = requireEntry(db, actor, apiBoardId, 'viewer', m.board_not_found());
  const membership = canAccess(db, actor, boardId, 'owner')
    ? null
    : (db
        .prepare(
          `${ANCESTORS} SELECT MIN(created_at) AS since FROM board_members
           WHERE user_id = ? AND board_id IN (SELECT id FROM ancestors)`,
        )
        .get(boardId, actor.id) as { since: string });
  const rows = db
    .prepare(
      `${SUBTREE}
       SELECT a.*, b.title AS board_title, u.username, u.display_name,
         EXISTS (SELECT 1 FROM entries e JOIN columns c ON c.id = e.column_id
           WHERE e.id = a.subject_id AND c.board_id = a.board_id AND e.archived_at IS NULL) AS is_here
       FROM activity a
       JOIN entries b ON b.id = a.board_id
       LEFT JOIN users u ON u.id = a.user_id
       WHERE a.board_id IN (SELECT id FROM subtree)
         AND a.created_at >= ? AND a.id < ?
       ORDER BY a.id DESC LIMIT ?`,
    )
    .all(
      boardId,
      membership?.since ?? '',
      before ?? Number.MAX_SAFE_INTEGER,
      PAGE_SIZE + 1,
    ) as unknown as Array<{
    id: number;
    board_id: string;
    board_title: string;
    kind: ActivityKind;
    subject_id: string;
    subject_type: EntryType | 'column';
    title: string;
    detail_json: string;
    created_at: string;
    username: string | null;
    display_name: string;
    is_here: number;
  }>;
  return {
    hasMore: rows.length > PAGE_SIZE,
    items: rows.slice(0, PAGE_SIZE).map((r) => ({
      id: r.id,
      person:
        r.username === null
          ? m.deleted_account()
          : personName({ username: r.username, displayName: r.display_name }),
      kind: r.kind,
      type: r.subject_type,
      title: r.title,
      detail: JSON.parse(r.detail_json) as ActivityDetail,
      boardId: toApiId(actor, r.board_id),
      board: r.board_id === boardId ? null : r.board_title,
      entryId: r.is_here ? r.subject_id : null,
      createdAt: r.created_at,
    })),
  };
}
