import type { EntryType } from './types.js';

export function boardHref(boardId: string): string {
  return boardId === 'root' ? '/' : `/boards/${encodeURIComponent(boardId)}`;
}

/** Link that opens a board or collection, or shows a card or link on its board. */
export function entryHref(entry: { id: string; type: EntryType; boardId: string }): string {
  return entry.type === 'board' || entry.type === 'collection'
    ? boardHref(entry.id)
    : `${boardHref(entry.boardId)}#entry-${entry.id}`;
}
