import type { CardLayoutPreference } from './types.js';

const STORAGE_KEY = 'matryo-card-layout';

export const CARD_LAYOUT_OPTIONS: ReadonlyArray<{
  value: CardLayoutPreference;
  label: string;
  description: string;
}> = [
  { value: 'minimal', label: 'Minimal', description: '1 title · no desc' },
  { value: 'standard', label: 'Standard', description: '1 title · 2 desc' },
  { value: 'detailed', label: 'Detailed', description: '2 title · 4 desc' },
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
