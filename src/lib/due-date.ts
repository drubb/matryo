import { m } from '#lib/paraglide/messages.js';
import { getFormatLocale } from '#lib/format-locale.js';

export type DueState = 'overdue' | 'today' | 'soon' | 'later';

const SOON_DAYS = 7;

/** Formats a local calendar date as YYYY-MM-DD, which sorts and compares as text. */
export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The last day that counts as soon. */
function soonLimit(now: Date): string {
  return toIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + SOON_DAYS));
}

export function getDueState(dueDate: string, now = new Date()): DueState {
  const today = toIsoDate(now);
  if (dueDate < today) return 'overdue';
  if (dueDate === today) return 'today';
  return dueDate <= soonLimit(now) ? 'soon' : 'later';
}

export type DueFilter = 'any' | 'overdue' | 'week' | 'none';

export const DUE_FILTERS: Array<{ value: DueFilter; label: string }> = [
  {
    value: 'any',
    get label() {
      return m.any_due_date();
    },
  },
  {
    value: 'overdue',
    get label() {
      return m.overdue();
    },
  },
  {
    value: 'week',
    get label() {
      return m.due_within_7_days();
    },
  },
  {
    value: 'none',
    get label() {
      return m.no_due_date();
    },
  },
];

/** Turns a filter into calendar dates for the server, which does not know the local time zone. */
export function dueFilterRange(
  filter: DueFilter,
  now = new Date(),
): { due?: 'none'; dueTo?: string } {
  if (filter === 'none') return { due: 'none' };
  if (filter === 'week') return { dueTo: soonLimit(now) };
  if (filter === 'any') return {};
  return { dueTo: toIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)) };
}

export function formatDueDate(dueDate: string, now = new Date()): string {
  const [year, month, day] = dueDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(getFormatLocale(), {
    month: 'short',
    day: 'numeric',
    ...(year === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}
