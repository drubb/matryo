<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { onMount } from 'svelte';
  import { Monitor, Moon, Sun } from '@lucide/svelte';
  import { applyTheme, getSystemTheme, readStoredTheme, type ThemePreference } from '#lib/theme.js';

  let pref = $state<ThemePreference>('system');
  let systemTheme = $state<'light' | 'dark'>('light');

  onMount(() => {
    pref = readStoredTheme();
    systemTheme = getSystemTheme();

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onMqChange = (e: MediaQueryListEvent) => {
      systemTheme = e.matches ? 'dark' : 'light';
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const next = readStoredTheme();
        pref = next;
        applyTheme(next, false);
      }
    };

    mq.addEventListener('change', onMqChange);
    window.addEventListener('storage', onStorage);
    return () => {
      mq.removeEventListener('change', onMqChange);
      window.removeEventListener('storage', onStorage);
    };
  });

  function select(next: ThemePreference) {
    pref = next;
    applyTheme(next, true);
  }
</script>

<div
  class="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-muted)] p-0.5"
  role="group"
  aria-label={m.theme_preference()}
>
  <button
    type="button"
    onclick={() => select('system')}
    title={m.system_theme_currently({ theme: systemTheme })}
    aria-label={m.system_theme_currently({ theme: systemTheme })}
    aria-pressed={pref === 'system'}
    class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors {pref ===
    'system'
      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <Monitor class="h-3.5 w-3.5" />
  </button>
  <button
    type="button"
    onclick={() => select('light')}
    title={m.light_theme()}
    aria-label={m.light_theme()}
    aria-pressed={pref === 'light'}
    class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors {pref ===
    'light'
      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <Sun class="h-3.5 w-3.5" />
  </button>
  <button
    type="button"
    onclick={() => select('dark')}
    title={m.dark_theme()}
    aria-label={m.dark_theme()}
    aria-pressed={pref === 'dark'}
    class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors {pref ===
    'dark'
      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
  >
    <Moon class="h-3.5 w-3.5" />
  </button>
</div>
