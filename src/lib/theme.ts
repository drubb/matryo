export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';
/** The color around an installed app, equal to `--bg-surface`. */
const SURFACE = { light: '#ffffff', dark: '#1b1f27' };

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
  if (typeof document !== 'undefined') {
    // One for each system theme. A chosen theme applies to both.
    for (const el of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      const systemTheme = el.media.includes('dark') ? 'dark' : 'light';
      el.content = SURFACE[pref === 'system' ? systemTheme : pref];
    }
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
