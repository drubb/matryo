<script lang="ts">
  import { Archive, CalendarDays, FolderInput, Tag, Trash2 } from '@lucide/svelte';
  import type { BoardSelection } from '#lib/board-selection.svelte.js';

  let {
    selection,
    onMove,
    onLabel,
    onDue,
    onArchive,
    onDelete,
    onDone,
  }: {
    selection: BoardSelection;
    onMove: () => void;
    onLabel: () => void;
    onDue: () => void;
    onArchive: () => void;
    onDelete: () => void;
    onDone: () => void;
  } = $props();

  let count = $derived(selection.entries.length);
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
  aria-label="Selected entries"
  class="@container mx-5 mb-3 shrink-0 rounded-xl border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-3 py-2"
>
  <div class="flex flex-wrap items-center gap-2">
    <span role="status" class="text-xs font-semibold text-[var(--text-primary)] tabular-nums">
      {count} selected
    </span>
    <button
      type="button"
      disabled={selection.visible.length === 0}
      onclick={() => selection.set(selection.visible, !hasAll)}
      class="mr-auto cursor-pointer text-xs font-semibold text-[var(--accent)] hover:underline disabled:cursor-not-allowed disabled:opacity-50"
    >
      {hasAll ? 'Select none' : `Select all ${selection.visible.length}`}
    </button>
    {@render action(FolderInput, 'Move', onMove)}
    {@render action(Tag, 'Labels', onLabel)}
    {@render action(CalendarDays, 'Due date', onDue)}
    {@render action(Archive, 'Archive', onArchive)}
    {@render action(Trash2, 'Delete', onDelete, true)}
    <button
      type="button"
      onclick={onDone}
      class="shrink-0 cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)]"
    >
      Done
    </button>
  </div>
</div>
