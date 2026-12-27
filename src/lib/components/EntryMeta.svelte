<script lang="ts">
  import {
    CalendarClock,
    ListChecks,
    MessageSquare,
    Paperclip,
    ThumbsUp,
    UserRound,
  } from '@lucide/svelte';
  import { formatDueDate, getDueState } from '#lib/due-date.js';
  import { personName } from '#lib/people.js';
  import type { EntrySummary, Label } from '#lib/types.js';
  import LabelChip from './LabelChip.svelte';

  let {
    entry,
    labels,
    tasks = null,
    votes = 0,
    now = new Date(),
  }: {
    entry: Pick<
      EntrySummary,
      'labelIds' | 'dueDate' | 'assignees' | 'commentCount' | 'attachmentCount'
    >;
    labels: Array<Pick<Label, 'id' | 'name' | 'color'>>;
    tasks?: { done: number; total: number } | null;
    /** Number of votes, on shared boards. */
    votes?: number;
    now?: Date;
  } = $props();

  let entryLabels = $derived(labels.filter((l) => entry.labelIds.includes(l.id)));
  let dueState = $derived(entry.dueDate ? getDueState(entry.dueDate, now) : null);
  let dueHint = $derived(
    dueState === 'overdue' ? 'Overdue' : dueState === 'today' ? 'Due today' : 'Due',
  );
</script>

{#if entryLabels.length > 0 || entry.dueDate || tasks || entry.assignees.length > 0 || entry.commentCount > 0 || entry.attachmentCount > 0 || votes > 0}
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
        {formatDueDate(entry.dueDate, now)}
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
    {#each entry.assignees as person (person.id)}
      <span
        title={`Assigned to ${personName(person)}`}
        class="inline-flex max-w-32 items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-secondary)]"
      >
        <UserRound class="h-3 w-3 shrink-0" aria-hidden="true" />
        <span class="sr-only">Assigned to</span>
        <span class="truncate">{personName(person)}</span>
      </span>
    {/each}
    {#if votes > 0}
      <span
        title={`${votes} ${votes === 1 ? 'vote' : 'votes'}`}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <ThumbsUp class="h-3 w-3" aria-hidden="true" />
        {votes}
        <span class="sr-only">{votes === 1 ? 'vote' : 'votes'}</span>
      </span>
    {/if}
    {#if entry.attachmentCount > 0}
      <span
        title={`${entry.attachmentCount} ${entry.attachmentCount === 1 ? 'file' : 'files'}`}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <Paperclip class="h-3 w-3" aria-hidden="true" />
        {entry.attachmentCount}
        <span class="sr-only">{entry.attachmentCount === 1 ? 'file' : 'files'}</span>
      </span>
    {/if}
    {#if entry.commentCount > 0}
      <span
        title={`${entry.commentCount} ${entry.commentCount === 1 ? 'comment' : 'comments'}`}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <MessageSquare class="h-3 w-3" aria-hidden="true" />
        {entry.commentCount}
        <span class="sr-only">{entry.commentCount === 1 ? 'comment' : 'comments'}</span>
      </span>
    {/if}
  </div>
{/if}
