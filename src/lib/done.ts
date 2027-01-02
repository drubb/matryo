import { m } from '#lib/paraglide/messages.js';
import type { DueFilter } from './due-date.js';

/**
 * Whether an entry is done after it was moved to another column. Columns for finished work mark what
 * arrives there, and take the mark back when it returns to another column of the same board. Between
 * boards, an entry keeps its mark.
 */
export function isDoneAfterMove(
  isDone: boolean,
  from: { boardId: string; marksDone: boolean },
  to: { boardId: string; marksDone: boolean },
): boolean {
  if (to.marksDone) return true;
  return isDone && !(from.marksDone && from.boardId === to.boardId);
}

export type StatusFilter = 'any' | 'open' | 'done';

export const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  {
    value: 'any',
    get label() {
      return m.done_or_not();
    },
  },
  {
    value: 'open',
    get label() {
      return m.is_not_done();
    },
  },
  {
    value: 'done',
    get label() {
      return m.is_done();
    },
  },
];

/**
 * Whether entries have to be done to match the filters, or undefined if that does not matter. What
 * is done is no longer due, so filters for due entries leave it out unless it was asked for.
 */
export function wantedStatus(status: StatusFilter, due: DueFilter): boolean | undefined {
  if (status !== 'any') return status === 'done';
  return due === 'overdue' || due === 'week' ? false : undefined;
}
