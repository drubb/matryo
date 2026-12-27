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
  import { personInitials, personName } from '#lib/people.js';
  import type { EntrySummary, Label } from '#lib/types.js';
  import LabelChip from './LabelChip.svelte';

  /** Labels and people that a card shows before it only counts them. */
  const MAX_SHOWN = 3;

  let {
    entry,
    labels,
    tasks = null,
    votes = 0,
    now = new Date(),
    showAll = false,
  }: {
    entry: Pick<
      EntrySummary,
      'labelIds' | 'dueDate' | 'assignees' | 'commentCount' | 'attachmentCount'
    >;
    labels: Array<Pick<Label, 'id' | 'name' | 'color'>>;
    tasks?: { done: number; total: number } | null;
    /** Number of votes, where voting is turned on. */
    votes?: number;
    now?: Date;
    /** Lists every label and the full name of everyone, for places with enough space. */
    showAll?: boolean;
  } = $props();

  let entryLabels = $derived(labels.filter((l) => entry.labelIds.includes(l.id)));
  let shownLabels = $derived(showAll ? entryLabels : entryLabels.slice(0, MAX_SHOWN));
  let shownPeople = $derived(showAll ? entry.assignees : entry.assignees.slice(0, MAX_SHOWN));
  let dueState = $derived(entry.dueDate ? getDueState(entry.dueDate, now) : null);
  let dueHint = $derived(
    dueState === 'overdue' ? 'Overdue' : dueState === 'today' ? 'Due today' : 'Due',
  );
</script>

{#snippet more(names: string[], label: string)}
  {#if names.length > 0}
    <span
      title={`${label}: ${names.join(', ')}`}
      class="inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg-muted)] px-1 text-[var(--text-secondary)] tabular-nums"
    >
      <span aria-hidden="true">+{names.length}</span>
      <span class="sr-only">{label}: {names.join(', ')}</span>
    </span>
  {/if}
{/snippet}

{#if entryLabels.length > 0 || entry.dueDate || tasks || entry.assignees.length > 0 || entry.commentCount > 0 || entry.attachmentCount > 0 || votes > 0}
  <div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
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
    {#each shownLabels as label (label.id)}
      <LabelChip {label} />
    {/each}
    {@render more(
      entryLabels.slice(shownLabels.length).map((l) => l.name),
      'Labels',
    )}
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
    {#each shownPeople as person (person.id)}
      {#if showAll}
        <span
          title={`Assigned to ${personName(person)}`}
          class="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-secondary)]"
        >
          <UserRound class="h-3 w-3 shrink-0" aria-hidden="true" />
          <span class="sr-only">Assigned to</span>
          <span class="truncate">{personName(person)}</span>
        </span>
      {:else}
        <span
          title={`Assigned to ${personName(person)}`}
          class="inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-muted)] px-1 text-[var(--text-secondary)]"
        >
          <span aria-hidden="true">{personInitials(person)}</span>
          <span class="sr-only">Assigned to {personName(person)}</span>
        </span>
      {/if}
    {/each}
    {@render more(entry.assignees.slice(shownPeople.length).map(personName), 'Assigned to')}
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
