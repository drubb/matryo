import { m } from '#lib/paraglide/messages.js';
import type { FontSizePreference } from './types.js';

const STORAGE_KEY = 'matryo-font-size';

export const FONT_SIZE_OPTIONS: ReadonlyArray<{
  value: FontSizePreference;
  label: string;
  percent: string;
}> = [
  {
    value: 'small',
    get label() {
      return m.small();
    },
    percent: '100%',
  },
  {
    value: 'medium',
    get label() {
      return m.medium();
    },
    percent: '110%',
  },
  {
    value: 'large',
    get label() {
      return m.large();
    },
    percent: '125%',
  },
];

export function isFontSizePreference(val: unknown): val is FontSizePreference {
  return val === 'small' || val === 'medium' || val === 'large';
}

export function readStoredFontSize(): FontSizePreference {
  if (typeof localStorage === 'undefined') return 'large';
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (isFontSizePreference(val)) return val;
  } catch {
    // ignore storage access errors
  }
  return 'large';
}

export function applyFontSize(pref: FontSizePreference, persist = true): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.fontSize = pref;
  }
  if (persist && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, pref);
    } catch {
      // ignore storage access errors
    }
  }
}
