import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import type { ImportResult } from '#lib/types.js';
import { deriveEmbedUrl } from '#lib/url.js';
import { VISIBLE_BOARDS, visibleBoardsParams, type Actor } from './access.js';
import { normalizeUrlForLookup } from './link-lookup.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { listLabels } from './labels.js';
import type { importSchema } from './schemas.js';
import { syncEntryUploads } from './upload-access.js';
import { uploadNamesIn } from './upload-refs.js';

type ImportInput = z.output<typeof importSchema>;
type ImportEntry = NonNullable<ImportInput['board']['entries']>[number];

function linksOnBoards(db: DatabaseSync, actor: Actor): Set<string> {
  const rows = db
    .prepare(
      `${VISIBLE_BOARDS}
       SELECT e.url FROM entries e JOIN columns c ON c.id = e.column_id
       WHERE c.board_id IN (SELECT id FROM visible_boards)
         AND e.type = 'link' AND e.url IS NOT NULL`,
    )
    .all(...visibleBoardsParams(actor)) as Array<{ url: string }>;
  return new Set(rows.map((r) => normalizeUrlForLookup(r.url)));
}

/**
 * Adds content from another app as a new board or collection at the end of the first column of
 * Home. Nothing that exists is changed. Labels are matched by name, and missing ones are created.
 */
export function importContent(db: DatabaseSync, actor: Actor, input: ImportInput): ImportResult {
  return withTransaction(db, () => {
    const home = db
      .prepare(
        `SELECT c.id, (SELECT COALESCE(MAX(e.position), -1) + 1 FROM entries e
           WHERE e.column_id = c.id AND e.archived_at IS NULL) AS next
         FROM columns c WHERE c.board_id = ? ORDER BY c.position ASC, c.created_at ASC LIMIT 1`,
      )
      .get(actor.rootBoardId) as { id: string; next: number } | undefined;
    if (!home) throw new DomainError(400, m.add_a_column_to_home_before_importing());

    const known = input.skipExistingLinks ? linksOnBoards(db, actor) : new Set<string>();
    const labelIds = new Map(listLabels(db, actor).map((l) => [l.name.toLowerCase(), l.id]));
    let entries = 0;
    let skippedLinks = 0;
    const refs = new Map<string, string>();

    const insertEntry = db.prepare(
      `INSERT INTO entries (id, column_id, type, title, description, position, url, embed_url,
         due_date, done_at, archived_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? THEN datetime('now') END, CASE WHEN ? THEN datetime('now') END)`,
    );
    const removeEntry = db.prepare('DELETE FROM entries WHERE id = ?');
    const insertColumn = db.prepare(
      'INSERT INTO columns (id, board_id, title, position) VALUES (?, ?, ?, ?)',
    );
    const insertLabel = db.prepare(
      'INSERT INTO labels (id, user_id, name, color) VALUES (?, ?, ?, ?)',
    );
    const insertEntryLabel = db.prepare(
      'INSERT OR IGNORE INTO entry_labels (entry_id, label_id) VALUES (?, ?)',
    );
    // Names from a file prove nothing, so comments of others are not linked to an account.
    const insertComment = db.prepare(
      `INSERT INTO comments (id, entry_id, user_id, author_name, body, created_at)
       VALUES (?, ?, ?, ?, ?, COALESCE(datetime(?), datetime('now')))`,
    );

    /** Returns how many entries were added. */
    const addColumn = (
      boardId: string,
      title: string,
      position: number,
      items: ImportEntry[],
    ): number => {
      const columnId = crypto.randomUUID();
      insertColumn.run(columnId, boardId, title, position);
      let next = 0;
      for (const item of items) if (addEntry(columnId, item, next)) next++;
      return next;
    };

    const addEntry = (columnId: string, item: ImportEntry, position: number): boolean => {
      const url = item.type === 'link' ? item.url : undefined;
      if (item.type === 'link') {
        if (!url) throw new DomainError(400, m.url_is_required_for_link_entries());
        if (known.has(normalizeUrlForLookup(url))) {
          skippedLinks++;
          return false;
        }
      }
      const id = crypto.randomUUID();
      insertEntry.run(
        id,
        columnId,
        item.type,
        item.title,
        item.description,
        position,
        url ?? null,
        url ? deriveEmbedUrl(url) : null,
        item.dueDate ?? null,
        Number(item.isDone ?? false),
        Number(item.archived ?? false),
      );
      entries++;
      if (item.ref) refs.set(item.ref, id);
      for (const { name, color } of item.labels ?? []) {
        const key = name.toLowerCase();
        let labelId = labelIds.get(key);
        if (!labelId) {
          labelId = crypto.randomUUID();
          insertLabel.run(labelId, actor.id, name, color);
          labelIds.set(key, labelId);
        }
        insertEntryLabel.run(id, labelId);
      }
      for (const c of item.type === 'collection' ? [] : (item.comments ?? [])) {
        const authorId = c.author === null ? actor.id : null;
        insertComment.run(crypto.randomUUID(), id, authorId, c.author ?? '', c.body, c.createdAt);
      }
      if (uploadNamesIn(item.description).size > 0) syncEntryUploads(db, actor, id);
      if (item.type === 'collection') {
        const items = item.entries ?? [];
        if (addColumn(id, m.items(), 0, items) === 0 && items.length > 0) {
          // All of its links were left out
          removeEntry.run(id);
          entries--;
          return false;
        }
      }
      return true;
    };

    const { board } = input;
    const boardId = crypto.randomUUID();
    insertEntry.run(
      boardId,
      home.id,
      board.type,
      board.title,
      board.description,
      Number(home.next),
      null,
      null,
      null,
      0,
      0,
    );
    if (board.type === 'collection') addColumn(boardId, m.items(), 0, board.entries ?? []);
    else (board.columns ?? []).forEach((c, index) => addColumn(boardId, c.title, index, c.entries));
    if (entries === 0 && skippedLinks > 0) {
      throw new DomainError(409, m.you_have_saved_all_of_these_links());
    }
    notifyEntry(db, boardId);
    return { boardId, entries, skippedLinks, refs: Object.fromEntries(refs) };
  });
}
