<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { ChevronDown, Tag, X } from '@lucide/svelte';
  import { VOTE_FILTERS, type BoardFilter } from '#lib/board-filter.svelte.js';
  import { STATUS_FILTERS } from '#lib/done.js';
  import { DUE_FILTERS } from '#lib/due-date.js';
  import { personName } from '#lib/people.js';
  import type { Label, Person } from '#lib/types.js';
  import Dropdown from './Dropdown.svelte';
  import LabelChip from './LabelChip.svelte';

  let {
    filter,
    labels,
    people,
    hasVoting,
    visibleCount,
    totalCount,
  }: {
    filter: BoardFilter;
    labels: Label[];
    /** Everyone who is assigned to something on this board. */
    people: Person[];
    hasVoting: boolean;
    visibleCount: number;
    totalCount: number;
  } = $props();

  let textEl = $state<HTMLInputElement | null>(null);

  export function focusText() {
    textEl?.focus();
  }

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
</script>

<div
  role="search"
  aria-label={m.filter_this_board()}
  class="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-3"
>
  <input
    bind:this={textEl}
    type="search"
    bind:value={filter.text}
    placeholder={m.filter_entries_placeholder()}
    aria-label={m.filter_entries_by_text()}
    class="{fieldClass} max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32 sm:w-44"
  />
  <select
    bind:value={filter.due}
    aria-label={m.filter_by_due_date()}
    class="{fieldClass} max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32"
  >
    {#each DUE_FILTERS as option (option.value)}
      <option value={option.value}>{option.label}</option>
    {/each}
  </select>
  <select
    bind:value={filter.status}
    aria-label={m.filter_by_status()}
    class="{fieldClass} max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32"
  >
    {#each STATUS_FILTERS as option (option.value)}
      <option value={option.value}>{option.label}</option>
    {/each}
  </select>
  {#if people.length > 0 || filter.person !== 'any'}
    <select
      bind:value={filter.person}
      aria-label={m.filter_by_person()}
      class="{fieldClass} max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32 sm:max-w-44"
    >
      <option value="any">{m.anyone()}</option>
      <option value="none">{m.nobody_assigned()}</option>
      {#each people as person (person.id)}
        <option value={String(person.id)}>{personName(person)}</option>
      {/each}
    </select>
  {/if}
  {#if hasVoting || filter.votes !== 'any'}
    <select
      bind:value={filter.votes}
      aria-label={m.filter_by_votes()}
      class="{fieldClass} max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32"
    >
      {#each VOTE_FILTERS as option (option.value)}
        <option value={option.value}>{option.label}</option>
      {/each}
    </select>
  {/if}
  {#if labels.length > 0}
    <Dropdown
      label={m.filter_by_labels()}
      class="{fieldClass} inline-flex cursor-pointer items-center gap-1.5"
    >
      {#snippet button()}
        <Tag class="h-3.5 w-3.5 text-[var(--text-secondary)]" />
        {m.labels()}
        <ChevronDown class="h-3 w-3 text-[var(--text-secondary)]" />
      {/snippet}
      {#snippet children()}
        <div class="flex max-w-xs flex-wrap gap-1.5 p-1">
          {#each labels as label (label.id)}
            <button
              type="button"
              aria-pressed={filter.labelIds.includes(label.id)}
              title={m.filter_by_label_name({ name: label.name })}
              onclick={() => filter.toggleLabel(label.id)}
              class="inline-flex max-w-full cursor-pointer rounded-full"
            >
              <LabelChip {label} checked={filter.labelIds.includes(label.id)} />
            </button>
          {/each}
        </div>
      {/snippet}
    </Dropdown>
  {/if}
  {#each labels.filter((l) => filter.labelIds.includes(l.id)) as label (label.id)}
    <span class="inline-flex max-w-40">
      <LabelChip {label}>
        <button
          type="button"
          onclick={() => filter.toggleLabel(label.id)}
          aria-label={m.stop_filtering_by_label_name({ name: label.name })}
          title={m.remove_from_the_filter()}
          class="-mr-0.5 inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-70 hover:bg-[var(--text-primary)]/15 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-offset-0!"
        >
          <X class="h-3 w-3" />
        </button>
      </LabelChip>
    </span>
  {/each}
  {#if filter.active}
    <span role="status" class="text-xs text-[var(--text-secondary)] tabular-nums">
      {m.count_of_total({ count: visibleCount, total: totalCount })}
    </span>
    <button
      type="button"
      onclick={() => filter.clear()}
      class="cursor-pointer text-xs font-semibold text-[var(--accent)] hover:underline"
    >
      {m.clear_filter()}
    </button>
  {/if}
</div>
