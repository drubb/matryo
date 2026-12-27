import { m } from '#lib/paraglide/messages.js';
import type { CardLayoutPreference } from './types.js';

const STORAGE_KEY = 'matryo-card-layout';

export const CARD_LAYOUT_OPTIONS: ReadonlyArray<{
  value: CardLayoutPreference;
  label: string;
  description: string;
}> = [
  {
    value: 'minimal',
    get label() {
      return m.minimal();
    },
    get description() {
      return m.title_only();
    },
  },
  {
    value: 'standard',
    get label() {
      return m.standard();
    },
    get description() {
      return m.n_2_lines_of_text();
    },
  },
  {
    value: 'detailed',
    get label() {
      return m.detailed();
    },
    get description() {
      return m.n_4_lines_of_text();
    },
  },
];

export function isCardLayoutPreference(val: unknown): val is CardLayoutPreference {
  return val === 'minimal' || val === 'standard' || val === 'detailed';
}

export function readStoredCardLayout(): CardLayoutPreference {
  if (typeof localStorage === 'undefined') return 'standard';
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (isCardLayoutPreference(val)) return val;
  } catch {
    // ignore storage access errors
  }
  return 'standard';
}

export function applyCardLayout(pref: CardLayoutPreference, persist = true): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.cardLayout = pref;
  }
  if (persist && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, pref);
    } catch {
      // ignore storage access errors
    }
  }
}
