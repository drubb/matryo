<script lang="ts">
  import type { AppSettings } from '#lib/types.js';

  let {
    settings,
    onSave,
  }: {
    settings: AppSettings;
    onSave: (changes: Partial<AppSettings>) => Promise<void>;
  } = $props();

  const uid = $props.id();
  let error = $state('');

  const EVENTS = [
    { key: 'inboxAssigned', label: 'Somebody assigns me' },
    { key: 'inboxCommented', label: 'Somebody comments on an entry I have to do with' },
    { key: 'inboxShared', label: 'Somebody shares a board with me or changes my access' },
    { key: 'reminders', label: 'Something is due' },
  ] as const;

  const DAYS = [
    { value: 0, label: 'On the day' },
    { value: 1, label: '1 day before' },
    { value: 2, label: '2 days before' },
    { value: 3, label: '3 days before' },
    { value: 7, label: '1 week before' },
    { value: 14, label: '2 weeks before' },
  ];
  const HOURS = Array.from({ length: 24 }, (_, hour) => ({
    value: hour,
    label: new Date(2000, 0, 1, hour).toLocaleTimeString('en', {
      hour: 'numeric',
      minute: '2-digit',
    }),
  }));

  let timeZone = $derived(
    settings.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
  );
  // Browsers leave out some names that they accept, such as UTC
  let timeZones = $derived(
    [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', timeZone])].toSorted(),
  );

  const selectClass =
    'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]';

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

  async function choose(
    key: 'reminderDays' | 'reminderHour' | 'timeZone',
    select: HTMLSelectElement,
  ) {
    await save({ [key]: key === 'timeZone' ? select.value : Number(select.value) });
    select.value = String(key === 'timeZone' ? timeZone : settings[key]);
  }
</script>

<section class="space-y-3 border-t border-[var(--border)] pt-5 first:border-t-0 first:pt-0">
  <fieldset class="min-w-0">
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
  {#if settings.reminders}
    <div class="grid gap-3 sm:grid-cols-3">
      <div>
        <label
          for="{uid}-days"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          Remind me
        </label>
        <select
          id="{uid}-days"
          value={settings.reminderDays}
          onchange={(e) => choose('reminderDays', e.currentTarget)}
          class={selectClass}
        >
          {#each DAYS as { value, label } (value)}<option {value}>{label}</option>{/each}
        </select>
      </div>
      <div>
        <label
          for="{uid}-hour"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          At
        </label>
        <select
          id="{uid}-hour"
          value={settings.reminderHour}
          onchange={(e) => choose('reminderHour', e.currentTarget)}
          class={selectClass}
        >
          {#each HOURS as { value, label } (value)}<option {value}>{label}</option>{/each}
        </select>
      </div>
      <div>
        <label
          for="{uid}-zone"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          Time zone
        </label>
        <select
          id="{uid}-zone"
          value={timeZone}
          onchange={(e) => choose('timeZone', e.currentTarget)}
          class={selectClass}
        >
          {#each timeZones as zone (zone)}
            <option value={zone}>{zone.replaceAll('_', ' ')}</option>
          {/each}
        </select>
      </div>
    </div>
  {/if}
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
</section>
