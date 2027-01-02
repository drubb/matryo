import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import { ownerIdOf, requireColumn, requireEntry, type Actor } from './access.js';
import { applyEntryDeletion, applyEntryUpdate, type EntryUpdate } from './boards.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { describeTransfer } from './members.js';
import type { bulkSchema } from './schemas.js';

/** Higher than any position, so entries go to the end of a column. */
const END = 1_000_000;

export interface BulkResult {
  changed: number;
  /** For deleted entries, to undo that. */
  trashIds?: string[];
}

/** Does the same to several entries or, if that is refused for one of them, to none. */
export function runBulkAction(
  db: DatabaseSync,
  actor: Actor,
  input: z.output<typeof bulkSchema>,
): BulkResult {
  const ids = [...new Set(input.ids)];
  const changed = ids.length;
  const updateAll = (update: EntryUpdate) => {
    for (const id of ids) applyEntryUpdate(db, actor, id, update);
    return { changed };
  };
  return withTransaction(db, (): BulkResult => {
    switch (input.action) {
      case 'move': {
        const { columnId, targetBoardId, transferOwnership } = input;
        // One question for all entries, instead of the one that the first entry would lead to
        if (!transferOwnership) {
          const boardId =
            targetBoardId === undefined
              ? requireColumn(db, actor, columnId!, 'editor', m.target_column_not_found())
              : requireEntry(db, actor, targetBoardId, 'editor', m.target_board_not_found());
          confirmTransfer(db, actor, ids, boardId);
        }
        return updateAll({ columnId, targetBoardId, position: END, transferOwnership });
      }
      case 'label': {
        const current = db.prepare('SELECT label_id FROM entry_labels WHERE entry_id = ?');
        for (const id of ids) {
          const entryId = requireEntry(db, actor, id, 'editor');
          const labels = current.all(entryId) as Array<{ label_id: string }>;
          const next = new Set([...labels.map((l) => l.label_id), ...input.add]);
          for (const labelId of input.remove) next.delete(labelId);
          applyEntryUpdate(db, actor, id, { labelIds: [...next] });
        }
        return { changed };
      }
      case 'due':
        return updateAll({ dueDate: input.dueDate });
      case 'done':
        return updateAll({ isDone: input.isDone });
      case 'archive':
        return updateAll({ archived: true });
      case 'unarchive': {
        // Archived entries remember their position. The last one that was archived comes first,
        // so that all of them return to where they were.
        const position = db.prepare('SELECT position FROM entries WHERE id = ?');
        for (const id of ids.toReversed()) {
          const row = position.get(requireEntry(db, actor, id, 'editor')) as { position: number };
          applyEntryUpdate(db, actor, id, { archived: false, position: row.position });
        }
        return { changed };
      }
      case 'delete':
        return { changed, trashIds: ids.map((id) => applyEntryDeletion(db, actor, id)) };
    }
  });
}

function confirmTransfer(db: DatabaseSync, actor: Actor, ids: string[], boardId: string): void {
  const newOwnerId = ownerIdOf(db, boardId)!;
  const own = ids
    .map((id) => requireEntry(db, actor, id, 'editor'))
    .filter((id) => ownerIdOf(db, id) === actor.id);
  if (newOwnerId !== actor.id && own.length > 0) {
    throw new DomainError(428, describeTransfer(db, own, newOwnerId));
  }
}
