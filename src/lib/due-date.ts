export type DueState = 'overdue' | 'today' | 'soon' | 'later';

const SOON_DAYS = 7;

/** Formats a local calendar date as YYYY-MM-DD, which sorts and compares as text. */
export function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function getDueState(dueDate: string, now = new Date()): DueState {
  const today = toIsoDate(now);
  if (dueDate < today) return 'overdue';
  if (dueDate === today) return 'today';
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() + SOON_DAYS);
  return dueDate <= toIsoDate(limit) ? 'soon' : 'later';
}

export function formatDueDate(dueDate: string, now = new Date()): string {
  const [year, month, day] = dueDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    ...(year === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}
