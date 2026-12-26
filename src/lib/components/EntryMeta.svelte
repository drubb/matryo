<script lang="ts">
  import { CalendarClock, ListChecks } from '@lucide/svelte';
  import { formatDueDate, getDueState } from '#lib/due-date.js';
  import type { EntrySummary, Label } from '#lib/types.js';
  import LabelChip from './LabelChip.svelte';

  let {
    entry,
    labels,
    tasks = null,
  }: {
    entry: Pick<EntrySummary, 'labelIds' | 'dueDate'>;
    labels: Label[];
    tasks?: { done: number; total: number } | null;
  } = $props();

  let entryLabels = $derived(labels.filter((l) => entry.labelIds.includes(l.id)));
  let dueState = $derived(entry.dueDate ? getDueState(entry.dueDate) : null);
  let dueHint = $derived(
    dueState === 'overdue' ? 'Overdue' : dueState === 'today' ? 'Due today' : 'Due',
  );
</script>

{#if entryLabels.length > 0 || entry.dueDate || tasks}
  <div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
    {#each entryLabels as label (label.id)}
      <LabelChip {label} />
    {/each}
    {#if entry.dueDate}
      <span
        title={`${dueHint}: ${entry.dueDate}`}
        class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 {dueState === 'overdue'
          ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
          : dueState === 'today'
            ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-[var(--border)] bg-[var(--bg-muted)] text-[var(--text-muted)]'}"
      >
        <CalendarClock class="h-3 w-3" aria-hidden="true" />
        <span class="sr-only">{dueHint}</span>
        {formatDueDate(entry.dueDate)}
      </span>
    {/if}
    {#if tasks}
      <span
        title={`${tasks.done} of ${tasks.total} tasks done`}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <ListChecks class="h-3 w-3" aria-hidden="true" />
        {tasks.done}/{tasks.total}
        <span class="sr-only">tasks done</span>
      </span>
    {/if}
  </div>
{/if}
