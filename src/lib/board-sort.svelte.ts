import { toasts } from './toast.svelte.js';
import type { EntrySummary } from './types.js';

export type SortOrder = 'manual' | 'due' | 'title' | 'newest' | 'oldest' | 'changed' | 'votes';

export const SORT_ORDERS: ReadonlyArray<{ value: SortOrder; label: string }> = [
  { value: 'manual', label: 'Manual order' },
  { value: 'due', label: 'Due date' },
  { value: 'title', label: 'Title' },
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'changed', label: 'Recently changed' },
  // Only offered where voting is turned on
  { value: 'votes', label: 'Most votes' },
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Dates and times are stored in formats that sort like text. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const COMPARE: Record<
  Exclude<SortOrder, 'manual'>,
  (a: EntrySummary, b: EntrySummary) => number
> = {
  // Entries without a date come last
  due: (a, b) => compareText(a.dueDate ?? '~', b.dueDate ?? '~'),
  title: (a, b) => collator.compare(a.title, b.title),
  newest: (a, b) => compareText(b.createdAt, a.createdAt),
  oldest: (a, b) => compareText(a.createdAt, b.createdAt),
  changed: (a, b) => compareText(b.updatedAt, a.updatedAt),
  votes: (a, b) => b.voteCount - a.voteCount,
};

/** Entries that are equal keep the order they were given by hand. */
export function sortEntries(entries: EntrySummary[], order: SortOrder): EntrySummary[] {
  return order === 'manual' ? entries : entries.toSorted(COMPARE[order]);
}

const STORAGE_KEY = 'matryo-board-sort';
/** Boards that were sorted last. Older ones are forgotten, so the list does not grow forever. */
const MAX_BOARDS = 100;

function readOrders(): Array<[boardId: string, order: SortOrder]> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored)
      ? stored.filter((item) => SORT_ORDERS.some(({ value }) => value === item?.[1]))
      : [];
  } catch {
    return []; // Storage can be turned off
  }
}

/** The order in which one person sees the entries on a board. It never changes the board itself. */
export class BoardSort {
  #boardId: string;
  #order = $state<SortOrder>('manual');
  active = $derived(this.#order !== 'manual');

  constructor(boardId: string) {
    this.#boardId = boardId;
  }

  get order(): SortOrder {
    return this.#order;
  }

  set order(order: SortOrder) {
    this.#order = order;
    const others = readOrders().filter(([id]) => id !== this.#boardId);
    const next = order === 'manual' ? others : [[this.#boardId, order], ...others];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(0, MAX_BOARDS)));
    } catch {
      // Then the choice only lasts until the page is left
    }
  }

  /** Reads the stored choice, which the server does not know. */
  load(): void {
    this.#order = readOrders().find(([id]) => id === this.#boardId)?.[1] ?? 'manual';
  }

  apply = (entries: EntrySummary[]): EntrySummary[] => sortEntries(entries, this.#order);

  /** Says why an entry stays where it is. */
  explain = (): void => {
    const { label } = SORT_ORDERS.find(({ value }) => value === this.#order)!;
    toasts.show(
      `This board is sorted (${label.toLowerCase()}). Choose “Manual order” to arrange entries yourself.`,
      'info',
    );
  };
}
