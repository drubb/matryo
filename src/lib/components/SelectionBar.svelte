<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import {
    Archive,
    CalendarDays,
    Circle,
    CircleCheck,
    FolderInput,
    Tag,
    Trash2,
  } from '@lucide/svelte';
  import type { BoardSelection } from '#lib/board-selection.svelte.js';

  let {
    selection,
    onMove,
    onLabel,
    onDue,
    onMarkDone,
    onArchive,
    onDelete,
    onDone,
  }: {
    selection: BoardSelection;
    onMove: () => void;
    onLabel: () => void;
    onDue: () => void;
    onMarkDone: (isDone: boolean) => void;
    onArchive: () => void;
    onDelete: () => void;
    onDone: () => void;
  } = $props();

  let count = $derived(selection.entries.length);
  let allDone = $derived(count > 0 && selection.entries.every((e) => e.isDone));
  let hasAll = $derived(count > 0 && count === selection.visible.length);
</script>

{#snippet action(ButtonIcon: typeof Archive, text: string, onclick: () => void, isDanger = false)}
  <button
    type="button"
    {onclick}
    disabled={count === 0 || selection.busy}
    title={text}
    aria-label={text}
    class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 {isDanger
      ? 'text-[var(--danger)] enabled:hover:bg-[var(--danger-soft)]'
      : 'text-[var(--text-primary)] enabled:hover:bg-[var(--bg-muted)]'}"
  >
    <ButtonIcon class="h-3.5 w-3.5" aria-hidden="true" />
    <span class="hidden @3xl:inline">{text}</span>
  </button>
{/snippet}

<div
  role="group"
  aria-label={m.selected_entries()}
  class="@container mx-5 mb-3 shrink-0 rounded-xl border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-3 py-2"
>
  <div class="flex flex-wrap items-center gap-2">
    <span role="status" class="text-xs font-semibold text-[var(--text-primary)] tabular-nums">
      {m.count_selected({ count })}
    </span>
    <button
      type="button"
      disabled={selection.visible.length === 0}
      onclick={() => selection.set(selection.visible, !hasAll)}
      class="mr-auto cursor-pointer text-xs font-semibold text-[var(--accent)] hover:underline disabled:cursor-not-allowed disabled:opacity-50"
    >
      {hasAll ? m.select_none() : m.select_all_count({ count: selection.visible.length })}
    </button>
    {@render action(FolderInput, m.move(), onMove)}
    {@render action(Tag, m.labels(), onLabel)}
    {@render action(CalendarDays, m.due_date(), onDue)}
    {@render action(
      allDone ? Circle : CircleCheck,
      allDone ? m.mark_as_not_done() : m.mark_as_done(),
      () => onMarkDone(!allDone),
    )}
    {@render action(Archive, m.archive(), onArchive)}
    {@render action(Trash2, m.delete(), onDelete, true)}
    <button
      type="button"
      onclick={onDone}
      class="shrink-0 cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)]"
    >
      {m.end_selection()}
    </button>
  </div>
</div>
