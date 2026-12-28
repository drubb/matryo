<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { GripVertical, Star, Trash2 } from '@lucide/svelte';
  import type {
    BoardTemplate,
    ColumnWithEntries,
    CreateEntryPayload,
    EntryLabel,
    EntrySummary,
  } from '#lib/types.js';
  import type { BoardSelection } from '#lib/board-selection.svelte.js';
  import type { ColumnDropTarget, EntryDropMode, EntryDropTarget } from '#lib/dnd.js';
  import { touchDrag } from '#lib/touch-drag.js';
  import type { VotingState } from '#lib/voting.js';
  import EntryCard from './EntryCard.svelte';
  import CreateEntryForm from './CreateEntryForm.svelte';

  let {
    column,
    templates = [],
    labels,
    readOnly = false,
    isVisible,
    selection,
    draggedEntryId = null,
    keyboardDraggedEntryId = null,
    entryDropTarget = null,
    draggedColumnId = null,
    isKeyboardDragging = false,
    columnDropTarget = null,
    highlighted = false,
    highlightedEntryId = null,
    onColumnDragStart,
    onColumnDragEnd,
    onColumnDragOver,
    onColumnDrop,
    onToggleColumnKeyboardDrag,
    onEntryDragStart,
    onEntryDragEnd,
    onEntryDragOver,
    onEntryDrop,
    onToggleEntryKeyboardDrag,
    onColumnAreaDragOver,
    onColumnAreaDrop,
    onRenameColumn,
    onToggleFavoriteColumn,
    onDeleteColumn,
    onCreateEntry,
    onToggleFavoriteEntry,
    voting,
    onVote,
    onEditEntry,
    onDeleteEntry,
    onOpenBoard,
  }: {
    column: ColumnWithEntries;
    templates?: BoardTemplate[];
    labels: EntryLabel[];
    /** For people who can only view the board. */
    readOnly?: boolean;
    /** Set while the board is filtered. Hidden entries keep their place in the column. */
    isVisible?: (entry: EntrySummary) => boolean;
    /** Set while entries can be selected. */
    selection?: BoardSelection;
    draggedEntryId: string | null;
    keyboardDraggedEntryId?: string | null;
    entryDropTarget: EntryDropTarget | null;
    draggedColumnId: string | null;
    isKeyboardDragging?: boolean;
    columnDropTarget: ColumnDropTarget | null;
    highlighted?: boolean;
    highlightedEntryId?: string | null;
    onColumnDragStart: (columnId: string, e: DragEvent) => void;
    onColumnDragEnd: () => void;
    onColumnDragOver: (columnId: string, side: 'left' | 'right', e: DragEvent) => void;
    onColumnDrop: (columnId: string, side: 'left' | 'right', e: DragEvent) => void;
    onToggleColumnKeyboardDrag?: (column: ColumnWithEntries) => void;
    onEntryDragStart: (entry: EntrySummary, e: DragEvent) => void;
    onEntryDragEnd: () => void;
    onEntryDragOver: (entry: EntrySummary, mode: EntryDropMode, e: DragEvent) => void;
    onEntryDrop: (entry: EntrySummary, mode: EntryDropMode, e: DragEvent) => void;
    onToggleEntryKeyboardDrag?: (entry: EntrySummary) => void;
    onColumnAreaDragOver: (columnId: string, e: DragEvent) => void;
    onColumnAreaDrop: (columnId: string, e: DragEvent) => void;
    onRenameColumn: (columnId: string, title: string) => Promise<unknown>;
    onToggleFavoriteColumn?: (column: ColumnWithEntries) => void;
    onDeleteColumn: (column: ColumnWithEntries) => void;
    onCreateEntry: (columnId: string, payload: CreateEntryPayload) => Promise<void>;
    onToggleFavoriteEntry?: (entry: EntrySummary) => void;
    voting?: VotingState;
    onVote?: (entry: EntrySummary, count: number) => void;
    onEditEntry: (entry: EntrySummary) => void;
    onDeleteEntry: (entry: EntrySummary) => void;
    onOpenBoard: (boardId: string) => void;
  } = $props();

  let visibleEntries = $derived(isVisible ? column.entries.filter(isVisible) : column.entries);

  /** Differ by the scrollbar, which moves the cards and their checkboxes to the left. */
  let listWidth = $state(0);
  let listInnerWidth = $state(0);
  let selectedCount = $derived(selection ? visibleEntries.filter(selection.has).length : 0);

  let editingTitle = $state(false);
  let draftTitle = $state('');
  let titleInputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (editingTitle && titleInputEl) {
      titleInputEl.focus();
      titleInputEl.select();
    }
  });

  function startRename() {
    draftTitle = column.title;
    editingTitle = true;
  }

  async function commitRename() {
    if (!editingTitle) return;
    editingTitle = false;
    const clean = draftTitle.trim();
    if (!clean || clean === column.title) return;
    await onRenameColumn(column.id, clean);
  }

  function handleHeaderDragOver(e: DragEvent) {
    if (readOnly) return;
    if (e.dataTransfer?.types.includes('application/x-matryo-column')) {
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget as HTMLElement;
      const rect = el.getBoundingClientRect();
      const side = e.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
      e.dataTransfer.dropEffect = 'move';
      onColumnDragOver(column.id, side, e);
    }
  }

  function handleHeaderDrop(e: DragEvent) {
    if (readOnly) return;
    if (e.dataTransfer?.types.includes('application/x-matryo-column')) {
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget as HTMLElement;
      const rect = el.getBoundingClientRect();
      const side = e.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
      onColumnDrop(column.id, side, e);
    }
  }

  function handleAreaDragOver(e: DragEvent) {
    if (readOnly) return;
    if (e.dataTransfer?.types.includes('application/x-matryo-entry')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      onColumnAreaDragOver(column.id, e);
    } else if (e.dataTransfer?.types.includes('application/x-matryo-column')) {
      handleHeaderDragOver(e);
    }
  }

  function handleAreaDrop(e: DragEvent) {
    if (readOnly) return;
    if (e.dataTransfer?.types.includes('application/x-matryo-entry')) {
      e.preventDefault();
      onColumnAreaDrop(column.id, e);
    } else if (e.dataTransfer?.types.includes('application/x-matryo-column')) {
      handleHeaderDrop(e);
    }
  }

  let isAppendTarget = $derived(
    entryDropTarget?.columnId === column.id && entryDropTarget.entryId === null,
  );
  let colSide = $derived(columnDropTarget?.columnId === column.id ? columnDropTarget.side : null);
</script>

<div class="relative flex h-full w-[18.5rem] shrink-0 flex-col">
  {#if colSide === 'left'}
    <div
      class="pointer-events-none absolute top-0 bottom-0 -left-2 z-20 w-1 rounded-full bg-[var(--accent)]"
    ></div>
  {/if}

  <section
    id={`col-${column.id}`}
    aria-label={column.title}
    ondragover={handleAreaDragOver}
    ondrop={handleAreaDrop}
    class="flex max-h-full flex-col rounded-2xl border bg-[var(--bg-column)] transition-all {draggedColumnId ===
    column.id
      ? 'opacity-45'
      : ''} {isKeyboardDragging
      ? 'border-[var(--accent)] ring-2 ring-[var(--accent)] shadow-md'
      : highlighted
        ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40'
        : isAppendTarget
          ? 'border-[var(--accent)]/70'
          : 'border-[var(--border)]'}"
  >
    <!-- Column header -->
    <div
      role="group"
      aria-label={m.title_header({ title: column.title })}
      draggable={!editingTitle && !readOnly}
      ondragstart={(e) => {
        if (editingTitle) {
          e.preventDefault();
          return;
        }
        onColumnDragStart(column.id, e);
      }}
      ondragend={onColumnDragEnd}
      class="group flex items-center gap-1 px-2.5 pt-2.5 pb-1.5"
    >
      {#if !readOnly}<button
          type="button"
          data-drag-handle={`column:${column.id}`}
          {@attach touchDrag}
          onclick={(e) => e.stopPropagation()}
          onkeydown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isKeyboardDragging) {
              e.preventDefault();
              e.stopPropagation();
              onToggleColumnKeyboardDrag?.(column);
            }
          }}
          aria-label={m.drag_column_title({ title: column.title })}
          aria-pressed={isKeyboardDragging}
          title={m.drag_to_reorder_column_or_press_enter()}
          class="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md transition-colors active:cursor-grabbing [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {isKeyboardDragging
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
            : 'text-[var(--text-muted)]/80 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
        >
          <GripVertical class="h-4 w-4" aria-hidden="true" />
        </button>{/if}

      {#if readOnly}
        <h2
          title={column.title}
          class="min-w-0 flex-1 truncate px-1 py-0.5 text-sm font-semibold text-[var(--text-primary)]"
        >
          {column.title}
        </h2>
      {:else if editingTitle}
        <input
          bind:this={titleInputEl}
          bind:value={draftTitle}
          type="text"
          maxlength="120"
          onblur={commitRename}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitRename();
            } else if (e.key === 'Escape') {
              editingTitle = false;
            }
          }}
          class="min-w-0 flex-1 rounded-md border border-[var(--accent)] bg-[var(--bg-surface)] px-2 py-0.5 text-sm font-semibold text-[var(--text-primary)]"
        />
      {:else}
        <button
          type="button"
          onclick={startRename}
          title={m.title_click_to_rename({ title: column.title })}
          class="min-w-0 flex-1 cursor-pointer truncate rounded-md px-1 py-0.5 text-left text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
        >
          {column.title}
        </button>
      {/if}

      <span
        class="shrink-0 rounded-full bg-[var(--bg-muted)] px-2 py-0.5 text-xs font-medium text-[var(--text-muted)] tabular-nums"
      >
        {isVisible ? `${visibleEntries.length}/` : ''}{column.entries.length}
      </span>

      {#if selection && visibleEntries.length > 0}
        <input
          type="checkbox"
          checked={selectedCount === visibleEntries.length}
          indeterminate={selectedCount > 0 && selectedCount < visibleEntries.length}
          onchange={(e) => selection.set(visibleEntries, e.currentTarget.checked)}
          aria-label={m.select_all_in_column_title({ title: column.title })}
          title={m.select_all_in_this_column()}
          style:margin-right={`calc(0.5rem + ${listWidth - listInnerWidth}px)`}
          class="ml-1 h-5 w-5 shrink-0 cursor-pointer accent-[var(--accent)]"
        />
      {:else if onToggleFavoriteColumn && !selection}
        <button
          type="button"
          onclick={() => onToggleFavoriteColumn(column)}
          aria-label={column.isFavorite
            ? m.remove_column_title_from_favorites({ title: column.title })
            : m.add_column_title_to_favorites({ title: column.title })}
          aria-pressed={Boolean(column.isFavorite)}
          title={column.isFavorite ? m.remove_from_favorites() : m.add_to_favorites()}
          class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-all hover:bg-[var(--bg-muted)] {column.isFavorite
            ? 'text-[var(--star)] opacity-100'
            : 'text-[var(--text-muted)] opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 hover:text-[var(--text-primary)]'}"
        >
          <Star class="h-3.5 w-3.5 {column.isFavorite ? 'fill-current' : ''}" />
        </button>
      {/if}

      {#if !readOnly}<button
          type="button"
          onclick={() => onDeleteColumn(column)}
          aria-label={m.delete_column_title({ title: column.title })}
          title={m.delete_column()}
          class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] opacity-0 transition-all group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>{/if}
    </div>

    <!-- Entries list -->
    <div
      bind:offsetWidth={listWidth}
      bind:clientWidth={listInnerWidth}
      role="list"
      class="kanban-scroll min-h-[2.5rem] flex-1 overflow-y-auto px-2.5 pt-1 pb-1"
    >
      {#each visibleEntries as entry (entry.id)}
        <EntryCard
          {entry}
          {labels}
          {readOnly}
          isSelected={selection?.has(entry)}
          onSelect={(e, selected) => selection?.set([e], selected)}
          isDragging={draggedEntryId === entry.id}
          isKeyboardDragging={keyboardDraggedEntryId === entry.id}
          highlighted={highlightedEntryId === entry.id}
          dropMode={entryDropTarget?.columnId === column.id && entryDropTarget.entryId === entry.id
            ? entryDropTarget.mode
            : null}
          canAcceptNest={draggedEntryId !== entry.id}
          onDragStart={onEntryDragStart}
          onDragEnd={onEntryDragEnd}
          onDragOver={onEntryDragOver}
          onDrop={onEntryDrop}
          onToggleKeyboardDrag={onToggleEntryKeyboardDrag}
          onToggleFavorite={onToggleFavoriteEntry}
          {voting}
          {onVote}
          onEdit={onEditEntry}
          onDelete={onDeleteEntry}
          {onOpenBoard}
        />
      {/each}

      {#if isAppendTarget && (column.entries.length === 0 || entryDropTarget?.entryId === null)}
        <div
          class="my-1.5 rounded-xl border border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/60 py-3 text-center text-xs font-medium text-[var(--accent)]"
        >
          {m.drop_here()}
        </div>
      {/if}
    </div>

    <!-- Quick add footer -->
    {#if !readOnly}
      <div class="p-2 pt-1">
        <CreateEntryForm {templates} onCreate={(payload) => onCreateEntry(column.id, payload)} />
      </div>
    {/if}
  </section>

  {#if colSide === 'right'}
    <div
      class="pointer-events-none absolute top-0 bottom-0 -right-2 z-20 w-1 rounded-full bg-[var(--accent)]"
    ></div>
  {/if}
</div>
