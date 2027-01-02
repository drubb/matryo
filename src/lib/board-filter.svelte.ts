import { m } from '#lib/paraglide/messages.js';
import { wantedStatus, type StatusFilter } from './done.js';
import { getDueState, type DueFilter } from './due-date.js';
import type { EntrySummary } from './types.js';

/** Whether a card or link has votes, from anyone. */
export type VoteFilter = 'any' | 'voted' | 'unvoted';

export const VOTE_FILTERS: ReadonlyArray<{ value: VoteFilter; label: string }> = [
  {
    value: 'any',
    get label() {
      return m.all_votes();
    },
  },
  {
    value: 'voted',
    get label() {
      return m.with_votes();
    },
  },
  {
    value: 'unvoted',
    get label() {
      return m.without_votes();
    },
  },
];

export interface BoardFilterCriteria {
  text: string;
  labelIds: string[];
  due: DueFilter;
  status: StatusFilter;
  /** ID of an assigned person, `none` for entries without one, or `any`. */
  person: string;
  votes: VoteFilter;
}

export function matchesFilter(
  entry: EntrySummary,
  { text, labelIds, due, status, person, votes }: BoardFilterCriteria,
  now = new Date(),
): boolean {
  const query = text.trim().toLowerCase();
  if (query) {
    const haystack = [
      entry.title,
      entry.summary?.plainSnippet ?? entry.description,
      entry.siteName ?? '',
      entry.url ?? '',
    ];
    if (!haystack.some((value) => value.toLowerCase().includes(query))) return false;
  }
  if (labelIds.length > 0 && !labelIds.some((id) => entry.labelIds.includes(id))) return false;
  if (person === 'none' && entry.assignees.length > 0) return false;
  if (person !== 'any' && person !== 'none') {
    if (!entry.assignees.some((p) => String(p.id) === person)) return false;
  }
  if (votes !== 'any') {
    if (entry.type !== 'card' && entry.type !== 'link') return false;
    if (entry.voteCount > 0 !== (votes === 'voted')) return false;
  }
  const isDone = wantedStatus(status, due);
  if (isDone !== undefined && entry.isDone !== isDone) return false;
  if (due === 'any') return true;
  if (!entry.dueDate) return due === 'none';
  if (due === 'none') return false;
  const state = getDueState(entry.dueDate, now);
  return due === 'overdue' ? state === 'overdue' : state !== 'later';
}

export class BoardFilter implements BoardFilterCriteria {
  open = $state(false);
  text = $state('');
  labelIds = $state<string[]>([]);
  due = $state<DueFilter>('any');
  status = $state<StatusFilter>('any');
  person = $state('any');
  votes = $state<VoteFilter>('any');
  active = $derived(
    this.text.trim() !== '' ||
      this.labelIds.length > 0 ||
      this.due !== 'any' ||
      this.status !== 'any' ||
      this.person !== 'any' ||
      this.votes !== 'any',
  );

  matches = (entry: EntrySummary): boolean => !this.active || matchesFilter(entry, this);

  toggleLabel(id: string): void {
    this.labelIds = this.labelIds.includes(id)
      ? this.labelIds.filter((other) => other !== id)
      : [...this.labelIds, id];
  }

  clear(): void {
    this.text = '';
    this.labelIds = [];
    this.due = 'any';
    this.status = 'any';
    this.person = 'any';
    this.votes = 'any';
  }
}
