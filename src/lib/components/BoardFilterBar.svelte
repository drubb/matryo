<script lang="ts">
  import type { BoardFilter, DueFilter } from '#lib/board-filter.svelte.js';
  import { personName } from '#lib/people.js';
  import type { Label, Person } from '#lib/types.js';
  import LabelChip from './LabelChip.svelte';

  let {
    filter,
    labels,
    people,
    visibleCount,
    totalCount,
  }: {
    filter: BoardFilter;
    labels: Label[];
    /** Everyone who is assigned to something on this board. */
    people: Person[];
    visibleCount: number;
    totalCount: number;
  } = $props();

  const DUE_OPTIONS: Array<{ value: DueFilter; label: string }> = [
    { value: 'any', label: 'Any due date' },
    { value: 'overdue', label: 'Overdue' },
    { value: 'week', label: 'Due within 7 days' },
    { value: 'none', label: 'No due date' },
  ];
  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
</script>

<div
  role="search"
  aria-label="Filter this board"
  class="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-3"
>
  <input
    type="search"
    bind:value={filter.text}
    placeholder="Filter entries…"
    aria-label="Filter entries by text"
    class="{fieldClass} w-44"
  />
  <select bind:value={filter.due} aria-label="Filter by due date" class={fieldClass}>
    {#each DUE_OPTIONS as option (option.value)}
      <option value={option.value}>{option.label}</option>
    {/each}
  </select>
  {#if people.length > 0 || filter.person !== 'any'}
    <select bind:value={filter.person} aria-label="Filter by person" class="{fieldClass} max-w-44">
      <option value="any">Anyone</option>
      <option value="none">Nobody assigned</option>
      {#each people as person (person.id)}
        <option value={String(person.id)}>{personName(person)}</option>
      {/each}
    </select>
  {/if}
  {#each labels as label (label.id)}
    <button
      type="button"
      aria-pressed={filter.labelIds.includes(label.id)}
      title={`Filter by label ${label.name}`}
      onclick={() => filter.toggleLabel(label.id)}
      class="inline-flex max-w-40 cursor-pointer rounded-full"
    >
      <LabelChip {label} checked={filter.labelIds.includes(label.id)} />
    </button>
  {/each}
  {#if filter.active}
    <span role="status" class="text-xs text-[var(--text-secondary)] tabular-nums">
      {visibleCount} of {totalCount}
    </span>
    <button
      type="button"
      onclick={() => filter.clear()}
      class="cursor-pointer text-xs font-semibold text-[var(--accent)] hover:underline"
    >
      Clear filter
    </button>
  {/if}
</div>
