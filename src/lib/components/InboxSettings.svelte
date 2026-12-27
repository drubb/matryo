<script lang="ts">
  import type { AppSettings } from '#lib/types.js';

  let {
    settings,
    onSave,
  }: {
    settings: AppSettings;
    onSave: (changes: Partial<AppSettings>) => Promise<void>;
  } = $props();

  let error = $state('');

  const EVENTS = [
    { key: 'inboxAssigned', label: 'Somebody assigns me' },
    { key: 'inboxCommented', label: 'Somebody comments on an entry I have to do with' },
    { key: 'inboxShared', label: 'Somebody shares a board with me or changes my access' },
  ] as const;

  async function save(changes: Partial<AppSettings>) {
    error = '';
    try {
      await onSave(changes);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save settings';
    }
  }

  async function toggle(key: (typeof EVENTS)[number]['key'], input: HTMLInputElement) {
    await save({ [key]: input.checked });
    input.checked = settings[key]; // In case it could not be saved
  }
</script>

<section class="space-y-3 border-t border-[var(--border)] pt-5">
  <fieldset>
    <legend class="text-sm font-semibold text-[var(--text-primary)]">Inbox</legend>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      Choose what appears in your inbox. Changes are saved right away.
    </p>
    <div class="mt-3 space-y-2">
      {#each EVENTS as { key, label } (key)}
        <label class="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={settings[key]}
            onchange={(e) => toggle(key, e.currentTarget)}
            class="h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
          {label}
        </label>
      {/each}
    </div>
  </fieldset>
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
</section>
