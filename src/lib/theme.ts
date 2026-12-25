export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';

function getMeta(): HTMLMetaElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector('meta[name="color-scheme"]');
}

export function readStoredTheme(): ThemePreference {
  if (typeof localStorage === 'undefined') return 'system';
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // ignore storage access errors
  }
  return 'system';
}

export function applyTheme(pref: ThemePreference, persist = true): void {
  const meta = getMeta();
  if (meta) {
    meta.content = pref === 'system' ? 'light dark' : pref;
  }
  if (persist && typeof localStorage !== 'undefined') {
    try {
      if (pref === 'system') {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, pref);
      }
    } catch {
      // ignore storage access errors
    }
  }
}

export function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
