import { m } from '#lib/paraglide/messages.js';
import { getDueState, type DueState } from './due-date.js';
import type { WorkItem } from './types.js';

export type WorkGroupId = DueState | 'undated';

/** Which entries of shared boards to show: all of them, or only what is assigned to the user. */
export type SharedWork = 'all' | 'assigned';

export interface WorkGroup {
  id: WorkGroupId;
  title: string;
  items: WorkItem[];
}

const GROUPS: ReadonlyArray<{ id: WorkGroupId; title: string }> = [
  {
    id: 'overdue',
    get title() {
      return m.overdue();
    },
  },
  {
    id: 'today',
    get title() {
      return m.today();
    },
  },
  {
    id: 'soon',
    get title() {
      return m.next_7_days();
    },
  },
  {
    id: 'later',
    get title() {
      return m.later();
    },
  },
  {
    id: 'undated',
    get title() {
      return m.assigned_to_me_without_a_due_date();
    },
  },
];

/** Sorts entries into groups by calendar day in the local time zone and leaves out empty groups. */
export function groupWork(items: WorkItem[], sharedWork: SharedWork, now: Date): WorkGroup[] {
  const visible = items.filter((item) => sharedWork === 'all' || !item.isShared || item.isAssigned);
  return GROUPS.map((group) => ({
    ...group,
    items: visible.filter(
      (item) => (item.dueDate ? getDueState(item.dueDate, now) : 'undated') === group.id,
    ),
  })).filter((group) => group.items.length > 0);
}

const STORAGE_KEY = 'matryo-my-work-shared';

export function readSharedWork(): SharedWork {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'assigned' ? 'assigned' : 'all';
  } catch {
    return 'all'; // Storage can be turned off
  }
}

export function storeSharedWork(value: SharedWork): void {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Then the choice only lasts until the page is left
  }
}
