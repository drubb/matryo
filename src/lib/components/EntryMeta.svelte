<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import {
    CalendarCheck,
    CalendarClock,
    CircleCheck,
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
    showDone = false,
  }: {
    entry: Pick<
      EntrySummary,
      'labelIds' | 'dueDate' | 'isDone' | 'assignees' | 'commentCount' | 'attachmentCount'
    >;
    labels: Array<Pick<Label, 'id' | 'name' | 'color'>>;
    tasks?: { done: number; total: number } | null;
    /** Number of votes, where voting is turned on. */
    votes?: number;
    now?: Date;
    /** Lists every label and the full name of everyone, for places with enough space. */
    showAll?: boolean;
    /** Says that the entry is done. Cards have a mark next to their title instead. */
    showDone?: boolean;
  } = $props();

  let entryLabels = $derived(labels.filter((l) => entry.labelIds.includes(l.id)));
  let shownLabels = $derived(showAll ? entryLabels : entryLabels.slice(0, MAX_SHOWN));
  let shownPeople = $derived(showAll ? entry.assignees : entry.assignees.slice(0, MAX_SHOWN));
  let dueState = $derived(entry.dueDate && !entry.isDone ? getDueState(entry.dueDate, now) : null);
  let dueHint = $derived(
    entry.isDone
      ? m.done_was_due()
      : dueState === 'overdue'
        ? m.overdue()
        : dueState === 'today'
          ? m.due_today()
          : m.due(),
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

{#if entryLabels.length > 0 || entry.dueDate || (showDone && entry.isDone) || tasks || entry.assignees.length > 0 || entry.commentCount > 0 || entry.attachmentCount > 0 || votes > 0}
  <div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
    {#if showDone && entry.isDone}
      <span
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-secondary)]"
      >
        <CircleCheck class="h-3 w-3 text-[var(--done)]" aria-hidden="true" />
        {m.is_done()}
      </span>
    {/if}
    {#if entry.dueDate}
      <span
        title={`${dueHint}: ${entry.dueDate}`}
        class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 {dueState === 'overdue'
          ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
          : dueState === 'today'
            ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-[var(--border)] bg-[var(--bg-muted)] text-[var(--text-muted)]'}"
      >
        {#if entry.isDone}
          <CalendarCheck class="h-3 w-3" aria-hidden="true" />
        {:else}
          <CalendarClock class="h-3 w-3" aria-hidden="true" />
        {/if}
        <span class="sr-only">{dueHint}</span>
        {formatDueDate(entry.dueDate, now)}
      </span>
    {/if}
    {#each shownLabels as label (label.id)}
      <LabelChip {label} />
    {/each}
    {@render more(
      entryLabels.slice(shownLabels.length).map((l) => l.name),
      m.labels(),
    )}
    {#if tasks}
      <span
        title={m.done_of_total_tasks_done({ done: tasks.done, total: tasks.total })}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <ListChecks class="h-3 w-3" aria-hidden="true" />
        {tasks.done}/{tasks.total}
        <span class="sr-only">{m.tasks_done()}</span>
      </span>
    {/if}
    {#each shownPeople as person (person.id)}
      {#if showAll}
        <span
          title={m.assigned_to_person({ person: personName(person) })}
          class="inline-flex max-w-full items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-secondary)]"
        >
          <UserRound class="h-3 w-3 shrink-0" aria-hidden="true" />
          <span class="sr-only">{m.assigned_to()}</span>
          <span class="truncate">{personName(person)}</span>
        </span>
      {:else}
        <span
          title={m.assigned_to_person({ person: personName(person) })}
          class="inline-flex h-6 min-w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-muted)] px-1 text-[var(--text-secondary)]"
        >
          <span aria-hidden="true">{personInitials(person)}</span>
          <span class="sr-only">
            {m.assigned_to_person({ person: personName(person) })}
          </span>
        </span>
      {/if}
    {/each}
    {@render more(entry.assignees.slice(shownPeople.length).map(personName), m.assigned_to())}
    {#if votes > 0}
      <span
        title={m.count_votes({ count: votes })}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <ThumbsUp class="h-3 w-3" aria-hidden="true" />
        <span aria-hidden="true">{votes}</span>
        <span class="sr-only">{m.count_votes({ count: votes })}</span>
      </span>
    {/if}
    {#if entry.attachmentCount > 0}
      <span
        title={m.count_files({ count: entry.attachmentCount })}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <Paperclip class="h-3 w-3" aria-hidden="true" />
        <span aria-hidden="true">{entry.attachmentCount}</span>
        <span class="sr-only">{m.count_files({ count: entry.attachmentCount })}</span>
      </span>
    {/if}
    {#if entry.commentCount > 0}
      <span
        title={m.count_comments({ count: entry.commentCount })}
        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[var(--text-muted)] tabular-nums"
      >
        <MessageSquare class="h-3 w-3" aria-hidden="true" />
        <span aria-hidden="true">{entry.commentCount}</span>
        <span class="sr-only">{m.count_comments({ count: entry.commentCount })}</span>
      </span>
    {/if}
  </div>
{/if}
