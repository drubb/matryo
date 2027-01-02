<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { getContext, onMount, tick, untrack } from 'svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { ArchiveRestore } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { BoardDragDrop } from '#lib/board-dnd.svelte.js';
  import { BoardFilter } from '#lib/board-filter.svelte.js';
  import { BoardKeyboardDrag } from '#lib/board-keyboard-dnd.svelte.js';
  import { BoardSort } from '#lib/board-sort.svelte.js';
  import { BoardSelection, countEntries, type BulkChange } from '#lib/board-selection.svelte.js';
  import { BoardState, isContainerType } from '#lib/board-state.svelte.js';
  import { boardHref } from '#lib/hrefs.js';
  import { KEYBOARD_DND_CONTEXT, type KeyboardDragController } from '#lib/dnd.js';
  import { readShortcut } from '#lib/shortcuts.js';
  import { toasts } from '#lib/toast.svelte.js';
  import { personName } from '#lib/people.js';
  import type {
    BoardDetail,
    BoardTemplate,
    BoardTreeNode,
    BoardVoting,
    CascadeStats,
    ColumnWithEntries,
    EntryCounts,
    EntrySummary,
    EntryType,
    Label,
    Person,
    UpdateEntryPayload,
  } from '#lib/types.js';
  import { canAddVotes, toVotingState } from '#lib/voting.js';
  import AddColumn from './AddColumn.svelte';
  import AttachmentList from './AttachmentList.svelte';
  import BoardFilterBar from './BoardFilterBar.svelte';
  import BoardHeader from './BoardHeader.svelte';
  import Breadcrumbs from './Breadcrumbs.svelte';
  import Column from './Column.svelte';
  import CommentList from './CommentList.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import CreateEntryForm from './CreateEntryForm.svelte';
  import EntryCard from './EntryCard.svelte';
  import LazyModal from './LazyModal.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import VoteList from './VoteList.svelte';

  let {
    initialDetail,
    boardTree,
    templates = [],
    labels: ownLabels,
    username,
    hasOtherUsers,
    singleKeyShortcuts,
  }: {
    initialDetail: BoardDetail;
    boardTree: BoardTreeNode[];
    templates?: BoardTemplate[];
    labels: Label[];
    username: string;
    hasOtherUsers: boolean;
    singleKeyShortcuts: boolean;
  } = $props();

  const boardState = new BoardState(() => initialDetail);
  // The board of this component never changes, see the key of its page.
  const sort = new BoardSort(untrack(() => initialDetail.board.id));
  onMount(() => sort.load());
  const drag = new BoardDragDrop(boardState, () => boardTree, sort);
  const filter = new BoardFilter();
  const selection = new BoardSelection(boardState, filter.matches);
  const kbDnd = getContext<KeyboardDragController>(KEYBOARD_DND_CONTEXT);
  const keyboardDrag = new BoardKeyboardDrag(kbDnd, boardState, drag, () => boardTree, sort);

  let board = $derived(boardState.board);
  let columns = $derived(boardState.columns);
  /** The columns as they appear on screen. Positions only make sense in `columns`. */
  let sortedColumns = $derived(
    sort.active ? columns.map((c) => ({ ...c, entries: sort.apply(c.entries) })) : columns,
  );
  let collectionColumn = $derived(boardState.isCollection ? (sortedColumns[0] ?? null) : null);
  let allEntries = $derived(columns.flatMap((c) => c.entries));
  let assignedPeople = $derived([
    ...new Map<number, Person>(
      allEntries.flatMap((e) => e.assignees.map((p) => [p.id, p] as const)),
    ).values(),
  ]);
  let owner = $derived(initialDetail.owner);
  let voting = $derived(toVotingState(initialDetail.voting, allEntries));
  let readOnly = $derived(initialDetail.access === 'viewer');
  /** While entries are selected, nothing else on the board can be changed. */
  let isLocked = $derived(readOnly || selection.active);
  /** Entries carry labels of the board's owner. */
  let labels = $derived(initialDetail.labels ?? ownLabels);

  let editingEntry = $state.raw<EntrySummary | null>(null);
  let bulkEdit = $state<'move' | 'label' | 'due' | null>(null);
  let saveTemplateOpen = $state(false);
  let archiveOpen = $state(false);
  let shareOpen = $state(false);
  let votingOpen = $state(false);
  let activityOpen = $state(false);
  let convertTarget = $state.raw<{
    id: string;
    type: 'board' | 'collection';
    title: string;
    entryCount: number;
    columnCount: number;
  } | null>(null);
  let pendingConfirm = $state.raw<{
    title: string;
    message: string;
    confirmLabel: string;
    action: () => Promise<void>;
    /** A second way to go on. Nothing is lost in either case then. */
    alternative?: { label: string; action: () => Promise<void> };
  } | null>(null);

  /** Moving, archiving, and deleting the board itself takes more than editing what is in it. */
  let canManageEditing = $derived(editingEntry?.id !== board.id || initialDetail.canManage);
  let editingLocation = $derived(editingEntry ? boardState.findEntry(editingEntry.id) : null);

  $effect(() => kbDnd.registerBoardBridge(keyboardDrag));
  // Before the page updates, so the dragged item does not jump back and forth.
  $effect.pre(() => {
    void initialDetail;
    untrack(keyboardDrag.handleReload);
  });

  // --- Scroll to and highlight the target of #col-<id> and #entry-<id> links ---
  let highlightedId = $state<string | null>(null);
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let lastHandledHash = '';

  $effect(() => {
    const { hash } = page.url;
    if (hash === lastHandledHash) return;
    const match = /^#(col|entry)-(.+)$/.exec(hash);
    if (!match) {
      lastHandledHash = '';
      return;
    }
    const [, kind, id] = match;
    const exists = kind === 'col' ? columns.some((c) => c.id === id) : boardState.findEntry(id);
    if (!exists) {
      if (kind === 'entry' && initialDetail.archivedCount > 0) {
        lastHandledHash = hash;
        archiveOpen = true;
      }
      return;
    }

    let cancelled = false;
    void tick().then(() => {
      requestAnimationFrame(() => {
        const el = document.getElementById(`${kind}-${id}`);
        if (cancelled || !el) return;
        lastHandledHash = hash;
        el.scrollIntoView({
          behavior: 'smooth',
          inline: 'center',
          block: kind === 'col' ? 'nearest' : 'center',
        });
        highlightedId = id;
        clearTimeout(highlightTimer);
        highlightTimer = setTimeout(() => (highlightedId = null), 1800);
      });
    });
    return () => {
      cancelled = true;
    };
  });

  const loadEntryModal = () => import('./EntryModal.svelte');
  const loadEntryDetailsModal = () => import('./EntryDetailsModal.svelte');

  /** Board pages only carry shortened entries, so the full one is loaded for editing. */
  async function openEntry(entry: { id: string }) {
    // Loads the dialog at the same time. If that fails, `LazyModal` says so.
    (readOnly ? loadEntryDetailsModal() : loadEntryModal()).catch(() => {});
    try {
      editingEntry = await apiRequest<EntrySummary>(`/api/entries/${encodeURIComponent(entry.id)}`);
    } catch (err) {
      toasts.showError(err, m.could_not_open_this_entry());
    }
  }

  async function saveEntry(patch: UpdateEntryPayload) {
    if (!editingEntry) return;
    const target = editingEntry;
    const updated = await boardState.patchEntry(target.id, patch);
    const known = boardState.findEntry(target.id);
    const stillHere =
      !known ||
      (patch.targetBoardId
        ? patch.targetBoardId === board.id
        : columns.some((c) => c.id === updated.columnId));

    if (target.id === board.id) {
      boardState.board = { ...board, ...updated, type: board.type };
    } else if (!stillHere) {
      boardState.removeEntry(target.id);
      toasts.show(m.moved_title({ title: updated.title }), 'success');
    } else {
      // The new text replaces the shortened version, including its precomputed summary.
      boardState.replaceEntry(target.id, {
        ...updated,
        columnId: known?.entry.columnId ?? updated.columnId,
        summary: undefined,
      });
    }
    // Both decide about reminders, whose number the layout shows
    const changesReminders = updated.isDone !== target.isDone || updated.dueDate !== target.dueDate;
    await boardState.refresh(
      target.dueDate && changesReminders ? 'all' : boardState.scopeFor(target),
    );
  }

  /** Changes by this tab are not announced to it, so the card gets the new numbers here. */
  function setCounts(entryId: string, counts: EntryCounts) {
    const entry = boardState.findEntry(entryId)?.entry;
    const keys = Object.keys(counts) as Array<keyof EntryCounts>;
    if (entry && keys.some((key) => entry[key] !== counts[key])) {
      boardState.replaceEntry(entryId, counts);
    }
  }

  async function restoreFromTrash(trashId: string, title: string) {
    try {
      await apiRequest(`/api/trash/${trashId}/restore`, { method: 'POST' });
      toasts.show(m.restored_title({ title }), 'success');
    } catch (err) {
      toasts.showError(err, m.failed_to_restore());
    }
    await invalidateAll();
  }

  async function deleteToTrash(path: string, title: string, apply: () => void, leaveBoard = false) {
    let trashId = '';
    const parentHref = boardState.parentHref;
    const request = async () => {
      ({ trashId } = await apiRequest<{ trashId: string }>(path, { method: 'DELETE' }));
      // Leave first: reloading the page of a deleted board would show an error.
      if (leaveBoard) await goto(parentHref);
    };
    const deleted = await boardState.optimistic(apply, request, { failure: m.failed_to_delete() });
    if (!deleted) return;
    toasts.show(m.moved_title_to_the_trash({ title }), 'success', {
      label: m.undo(),
      run: () => restoreFromTrash(trashId, title),
    });
  }

  function describeContents(stats: CascadeStats | null): string {
    if (!stats) return m.everything_inside_it();
    return m.items_and_boards({
      items: m.count_items({ count: stats.cards }),
      boards: m.count_nested_boards({ count: stats.boards }),
    });
  }

  async function confirmDelete(
    kind: string,
    title: string,
    path: string,
    action: () => Promise<void>,
    isShared = false,
  ) {
    const stats = await apiRequest<CascadeStats>(`${path}/stats`).catch(() => null);
    const isEmpty = stats !== null && stats.cards + stats.boards === 0;
    const restoring = owner
      ? m.it_goes_to_the_trash_of_person({ person: personName(owner) })
      : m.you_can_restore_it_for_30_days();
    const sharing = isShared ? m.until_then_nobody_you_shared_it_with() : '';
    pendingConfirm = {
      title: m.delete_kind_question({ kind }),
      message: isEmpty
        ? m.move_the_empty_kind_to_the_trash({
            kind,
            title,
            note: sharing && ` ${restoring}${sharing}`,
          })
        : m.move_title_to_the_trash_along_with({
            title,
            contents: describeContents(stats),
            restoring,
            sharing,
          }),
      confirmLabel: m.delete_kind({ kind }),
      action,
    };
  }

  function deleteColumn(column: ColumnWithEntries) {
    const path = `/api/columns/${encodeURIComponent(column.id)}`;
    return confirmDelete('column', column.title, path, () =>
      deleteToTrash(path, column.title, () => {
        boardState.columns = boardState.columns.filter((c) => c.id !== column.id);
      }),
    );
  }

  /** Asks about the entries that are in the column already, unless all of them are done. */
  async function toggleMarksDone(column: ColumnWithEntries) {
    const count = column.entries.filter((e) => !e.isDone).length;
    if (column.marksDone || count === 0) {
      await boardState.setMarksDone(column.id, !column.marksDone);
      return;
    }
    const mark = async (completeEntries: boolean) => {
      await boardState.setMarksDone(column.id, true, completeEntries);
    };
    pendingConfirm = {
      title: m.mark_existing_entries_as_done_question(),
      message: m.column_marks_entries_count_are_not_done({ title: column.title, count }),
      confirmLabel: m.mark_as_done(),
      action: () => mark(true),
      alternative: { label: m.only_new_entries(), action: () => mark(false) },
    };
  }

  /** Cards and links go straight to the trash, since the message offers to undo it. */
  function deleteEntry(entry: { id: string; type: EntryType; title: string; isShared?: boolean }) {
    const path = `/api/entries/${encodeURIComponent(entry.id)}`;
    const isCurrentBoard = entry.id === board.id;
    const remove = () =>
      deleteToTrash(path, entry.title, () => boardState.removeEntry(entry.id), isCurrentBoard);
    return isContainerType(entry.type)
      ? confirmDelete(entry.type, entry.title, path, remove, entry.isShared)
      : remove();
  }

  async function setArchived(entry: { id: string; title: string }, archived: boolean) {
    const position = boardState.findEntry(entry.id)?.index;
    await boardState.patchEntry(entry.id, { archived });
    if (archived && entry.id === board.id) await goto(boardState.parentHref);
    if (archived) boardState.removeEntry(entry.id);
    await boardState.refresh();
    if (!archived) return;
    toasts.show(m.archived_title({ title: entry.title }), 'success', {
      label: m.undo(),
      run: async () => {
        await boardState.patchEntry(entry.id, { archived: false, position }).catch((err) => {
          toasts.showError(err, m.failed_to_restore());
        });
        await invalidateAll();
      },
    });
  }

  async function runOnSelection(change: BulkChange) {
    const done = await selection.apply(change);
    if (!done) return;
    bulkEdit = null;
    const what = countEntries(done.ids.length);
    const undo = (path: string, body: object) => ({
      label: m.undo(),
      run: async () => {
        try {
          await apiRequest(path, { method: 'POST', body: JSON.stringify(body) });
          toasts.show(m.restored_what({ what }), 'success');
        } catch (err) {
          toasts.showError(err, m.failed_to_restore());
        }
        await invalidateAll();
      },
    });
    if (change.action === 'delete') {
      toasts.show(
        m.moved_what_to_the_trash({ what }),
        'success',
        undo('/api/trash/restore', { ids: done.trashIds }),
      );
    } else if (change.action === 'archive') {
      toasts.show(
        m.archived_what({ what }),
        'success',
        undo('/api/entries/bulk', { action: 'unarchive', ids: done.ids }),
      );
    } else {
      toasts.show(
        change.action === 'move' ? m.moved_what({ what }) : m.changed_what({ what }),
        'success',
      );
    }
  }

  /** Asks only if boards are among the entries, since their contents are easy to forget. */
  function deleteSelection() {
    const boards = selection.entries.filter((e) => isContainerType(e.type)).length;
    const action = () => runOnSelection({ action: 'delete' });
    if (boards === 0) return action();
    const what = countEntries(selection.entries.length);
    pendingConfirm = {
      title: m.delete_what({ what }),
      message: [
        m.move_selection_to_the_trash({ what, count: boards }),
        owner
          ? m.they_go_to_the_trash_of_person({ person: personName(owner) })
          : m.you_can_restore_them_for_30_days(),
      ].join(' '),
      confirmLabel: m.delete(),
      action,
    };
  }

  /** The checkbox or button with the focus is gone afterwards. */
  function stopSelecting() {
    selection.stop();
    viewEl?.querySelector<HTMLElement>('[data-action="select"]')?.focus();
  }

  async function saveTemplate(payload: {
    name: string;
    description: string;
    includeEntries: boolean;
    isShared: boolean;
  }) {
    const saved = await apiRequest<BoardTemplate>('/api/templates', {
      method: 'POST',
      body: JSON.stringify({ boardId: board.id, ...payload }),
    });
    toasts.show(m.saved_template_name({ name: saved.name }), 'success');
    await invalidateAll();
  }

  async function saveVoting(changed: BoardVoting) {
    await apiRequest(`/api/boards/${encodeURIComponent(board.id)}/voting`, {
      method: 'PUT',
      body: JSON.stringify(changed),
    });
    toasts.show(m.settings_for_votes_saved(), 'success');
    await boardState.refresh('board');
  }

  function confirmRemovingVotes() {
    votingOpen = false;
    pendingConfirm = {
      title: m.remove_all_votes_question(),
      message:
        initialDetail.isShared || initialDetail.isPublic
          ? m.remove_all_votes_of_everyone_message({ title: board.title })
          : m.remove_all_votes_message({ title: board.title }),
      confirmLabel: m.remove_votes(),
      action: async () => {
        try {
          await apiRequest(`/api/boards/${encodeURIComponent(board.id)}/votes`, {
            method: 'DELETE',
          });
          toasts.show(m.removed_all_votes(), 'success');
        } catch (err) {
          toasts.showError(err, m.failed_to_remove_the_votes());
        }
        await boardState.refresh('board');
      },
    };
  }

  async function vote(entry: EntrySummary, count: number) {
    const added = count - entry.myVotes;
    if (voting && added > 0 && !canAddVotes(voting, added)) {
      toasts.show(m.you_have_no_votes_left_on_this_board(), 'info');
      return;
    }
    await keepFocus(() => boardState.setVotes(entry, count));
  }

  function toggleDone(entry: EntrySummary) {
    return keepFocus(() => boardState.toggleDone(entry));
  }

  /** On a sorted board, a change can move the card to another place, which takes the focus away. */
  async function keepFocus(change: () => Promise<unknown>) {
    const button = document.activeElement as HTMLElement | null;
    const isSaved = change();
    await tick();
    if (document.activeElement === document.body) button?.focus();
    await isSaved;
  }

  async function duplicateEntry(entry: EntrySummary) {
    const copy = await apiRequest<EntrySummary>(
      `/api/entries/${encodeURIComponent(entry.id)}/duplicate`,
      { method: 'POST' },
    );
    toasts.show(m.added_title({ title: copy.title }), 'success');
    await invalidateAll();
  }

  async function convert(payload: {
    targetType: 'board' | 'collection';
    templateId?: string | null;
  }) {
    if (!convertTarget) return;
    const updated = await apiRequest<BoardDetail>(
      `/api/entries/${encodeURIComponent(convertTarget.id)}/convert`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    toasts.show(
      m.converted_title_to_type({
        title: updated.board.title,
        type: payload.targetType,
      }),
      'success',
    );
    await invalidateAll();
  }

  let viewEl = $state<HTMLElement | null>(null);
  let filterBar = $state<ReturnType<typeof BoardFilterBar> | null>(null);

  async function handleShortcut(e: KeyboardEvent) {
    if (e.key === 'Escape' && selection.active && !e.defaultPrevented) {
      if (!document.querySelector('dialog[open], :popover-open')) stopSelecting();
      return;
    }
    const shortcut = kbDnd.active ? null : readShortcut(e, singleKeyShortcuts);
    if (shortcut === 'new-entry') {
      const column = document.activeElement?.closest('section[id^="col-"]');
      const control = (column ?? viewEl)?.querySelector<HTMLElement>('[data-new-entry]');
      if (!control) return;
      e.preventDefault();
      // Either the button that opens the form, or the field of a form that is open already
      if (control instanceof HTMLButtonElement) control.click();
      else control.focus();
    } else if (shortcut === 'filter') {
      e.preventDefault();
      filter.open = true;
      await tick();
      filterBar?.focusText();
    } else if (shortcut === 'select' && !readOnly && !selection.active) {
      e.preventDefault();
      const card = document.activeElement?.closest('[id^="entry-"]');
      const entryId = card?.id.slice('entry-'.length);
      selection.start(entryId);
      await tick();
      // The card cannot have the focus in this mode, but its checkbox can
      if (entryId) card?.querySelector<HTMLElement>('input')?.focus();
    }
  }
</script>

<svelte:window onkeydown={handleShortcut} />

<!-- Scrolls as a whole if the header leaves too little space, such as on a phone held sideways. -->
<div
  bind:this={viewEl}
  class="kanban-scroll flex h-full flex-col overflow-x-hidden overflow-y-auto"
>
  {#if board.archivedAt}
    <div
      class="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--border)] bg-[var(--bg-muted)] px-5 py-2 text-sm text-[var(--text-primary)]"
    >
      {m.this_type_is_archived_and_hidden_from({ type: board.type })}
      {#if initialDetail.canManage}<button
          type="button"
          onclick={() =>
            setArchived(board, false).catch((err) => toasts.showError(err, m.failed_to_restore()))}
          class="inline-flex cursor-pointer items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
        >
          <ArchiveRestore class="h-3.5 w-3.5" aria-hidden="true" />
          {m.restore()}
        </button>{/if}
    </div>
  {/if}

  <Breadcrumbs items={initialDetail.breadcrumbs} />

  <BoardHeader
    {board}
    access={initialDetail.access}
    {owner}
    {labels}
    archivedCount={initialDetail.archivedCount}
    isShared={initialDetail.isShared}
    isPublic={initialDetail.isPublic}
    {voting}
    hasPath={initialDetail.breadcrumbs.length > 1}
    filterOpen={filter.open}
    filterActive={filter.active}
    {sort}
    onToggleFilter={() => {
      filter.open = !filter.open;
      if (!filter.open) filter.clear();
    }}
    isSelecting={selection.active}
    onToggleSelection={() => (selection.active ? selection.stop() : selection.start())}
    onToggleFavorite={() => boardState.toggleFavoriteEntry(board)}
    onEdit={() => openEntry(board)}
    onShowArchive={() => (archiveOpen = true)}
    onShare={() => (shareOpen = true)}
    onShowActivity={() => (activityOpen = true)}
    onConvert={() =>
      (convertTarget = {
        id: board.id,
        type: board.type,
        title: board.title,
        entryCount: allEntries.length,
        columnCount: columns.length,
      })}
    onSetUpVoting={() => (votingOpen = true)}
    onSaveTemplate={() => (saveTemplateOpen = true)}
  />

  {#if filter.open}
    <BoardFilterBar
      bind:this={filterBar}
      {filter}
      {labels}
      people={assignedPeople}
      hasVoting={voting !== undefined}
      visibleCount={allEntries.filter(filter.matches).length}
      totalCount={allEntries.length}
    />
  {/if}

  {#if selection.active}
    <SelectionBar
      {selection}
      onMove={() => (bulkEdit = 'move')}
      onLabel={() => (bulkEdit = 'label')}
      onDue={() => (bulkEdit = 'due')}
      onMarkDone={(isDone) => runOnSelection({ action: 'done', isDone })}
      onArchive={() => runOnSelection({ action: 'archive' })}
      onDelete={deleteSelection}
      onDone={stopSelecting}
    />
  {/if}

  {#if collectionColumn}
    <!-- Collection grid view (no columns) -->
    <div
      class="kanban-scroll min-h-[min(22rem,100%)] flex-1 overflow-y-auto px-5 pt-1 pb-6"
      role="list"
      aria-label={m.title_entries({ title: board.title })}
      ondragover={(e) => {
        if (!isLocked && e.dataTransfer?.types.includes('application/x-matryo-entry')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          drag.onColumnAreaDragOver(collectionColumn.id);
        }
      }}
      ondrop={(e) => {
        if (!isLocked && e.dataTransfer?.types.includes('application/x-matryo-entry')) {
          e.preventDefault();
          void drag.onColumnAreaDrop(collectionColumn.id, e);
        }
      }}
    >
      <div class="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each collectionColumn.entries.filter(filter.matches) as entry (entry.id)}
          <EntryCard
            {entry}
            {labels}
            readOnly={isLocked}
            isSelected={selection.active ? selection.has(entry) : undefined}
            onSelect={(e, selected) => selection.set([e], selected)}
            {drag}
            isKeyboardDragging={kbDnd.isActive('entry', entry.id)}
            highlighted={highlightedId === entry.id}
            onToggleKeyboardDrag={(e) => {
              filter.clear();
              keyboardDrag.startEntry(e);
            }}
            onToggleFavorite={(e) => boardState.toggleFavoriteEntry(e)}
            onToggleDone={toggleDone}
            {voting}
            onVote={vote}
            onEdit={openEntry}
            onDelete={deleteEntry}
            onOpenBoard={(boardId) => goto(boardHref(boardId))}
          />
        {/each}

        {#if !isLocked}<div class="py-1">
            <div
              class="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-column)]/40 p-1"
            >
              <CreateEntryForm
                {templates}
                onCreate={(payload) => boardState.createEntry(collectionColumn.id, payload)}
              />
            </div>
          </div>{/if}
      </div>
    </div>
  {:else}
    <!-- Horizontal Kanban canvas -->
    <div
      class="kanban-scroll flex min-h-[min(22rem,100%)] flex-1 items-start gap-4 overflow-x-auto px-5 pt-1 pb-6"
    >
      {#each sortedColumns as column (column.id)}
        <Column
          {column}
          {templates}
          {labels}
          readOnly={isLocked}
          selection={selection.active ? selection : undefined}
          isVisible={filter.active ? filter.matches : undefined}
          {drag}
          keyboardDraggedEntryId={kbDnd.active?.kind === 'entry' ? kbDnd.active.id : null}
          isKeyboardDragging={kbDnd.isActive('column', column.id)}
          highlighted={highlightedId === column.id}
          highlightedEntryId={highlightedId}
          onToggleColumnKeyboardDrag={keyboardDrag.startColumn}
          onToggleEntryKeyboardDrag={(entry) => {
            // Positions only make sense to step through when every entry is visible.
            filter.clear();
            keyboardDrag.startEntry(entry);
          }}
          onRenameColumn={(id, title) => boardState.renameColumn(id, title)}
          onToggleFavoriteColumn={(c) => boardState.toggleFavoriteColumn(c)}
          onToggleMarksDone={toggleMarksDone}
          onDeleteColumn={deleteColumn}
          onCreateEntry={(id, payload) => boardState.createEntry(id, payload)}
          onToggleFavoriteEntry={(entry) => boardState.toggleFavoriteEntry(entry)}
          onToggleDoneEntry={toggleDone}
          {voting}
          onVote={vote}
          onEditEntry={openEntry}
          onDeleteEntry={deleteEntry}
          onOpenBoard={(boardId) => goto(boardHref(boardId))}
        />
      {/each}
      {#if !isLocked}
        <AddColumn onAdd={(title) => boardState.addColumn(title)} />
      {/if}
    </div>
  {/if}
</div>

<LazyModal
  open={editingEntry !== null && !readOnly}
  load={loadEntryModal}
  onFail={() => (editingEntry = null)}
>
  {#snippet children(EntryModal)}
    <EntryModal
      open={editingEntry !== null && !readOnly}
      entry={editingEntry}
      currentBoardId={board.id}
      currentColumnId={editingLocation?.column.id ?? null}
      currentIndex={editingLocation?.index ?? 0}
      isSorted={sort.active}
      {voting}
      localColumns={boardState.isCollection
        ? []
        : columns.map((c) => ({ id: c.id, title: c.title, itemCount: c.entries.length }))}
      {boardTree}
      {owner}
      {labels}
      onCountsChanged={setCounts}
      onSave={saveEntry}
      onArchive={canManageEditing ? setArchived : undefined}
      onDuplicate={canManageEditing ? duplicateEntry : undefined}
      onDelete={canManageEditing ? deleteEntry : undefined}
      onClose={() => (editingEntry = null)}
    />
  {/snippet}
</LazyModal>

<LazyModal
  open={bulkEdit !== null}
  load={() => import('./BulkEditModal.svelte')}
  onFail={() => (bulkEdit = null)}
>
  {#snippet children(BulkEditModal)}
    <BulkEditModal
      kind={bulkEdit}
      entries={selection.entries}
      currentBoardId={board.id}
      {boardTree}
      {owner}
      {labels}
      busy={selection.busy}
      onApply={runOnSelection}
      onClose={() => (bulkEdit = null)}
    />
  {/snippet}
</LazyModal>

<LazyModal
  open={editingEntry !== null && readOnly}
  load={loadEntryDetailsModal}
  onFail={() => (editingEntry = null)}
>
  {#snippet children(EntryDetailsModal)}
    <EntryDetailsModal
      entry={readOnly ? editingEntry : null}
      {labels}
      onClose={() => (editingEntry = null)}
    >
      {#snippet children(entry)}
        {#if voting}
          <VoteList {entry} {voting} onChanged={(counts) => setCounts(entry.id, counts)} />
        {/if}
        <AttachmentList
          entryId={entry.id}
          canWrite={false}
          onCountChanged={(attachmentCount) => setCounts(entry.id, { attachmentCount })}
        />
        <CommentList
          entryId={entry.id}
          canWrite={false}
          onCountChanged={(commentCount) => setCounts(entry.id, { commentCount })}
        />
      {/snippet}
    </EntryDetailsModal>
  {/snippet}
</LazyModal>

<LazyModal
  open={shareOpen}
  load={() => import('./ShareModal.svelte')}
  onFail={() => (shareOpen = false)}
>
  {#snippet children(ShareModal)}
    <ShareModal
      open={shareOpen}
      boardId={board.id}
      boardTitle={board.title}
      isOwner={initialDetail.access === 'owner'}
      isPublic={initialDetail.isPublic}
      currentUsername={username}
      onClose={() => (shareOpen = false)}
    />
  {/snippet}
</LazyModal>

<LazyModal
  open={votingOpen}
  load={() => import('./VotingModal.svelte')}
  onFail={() => (votingOpen = false)}
>
  {#snippet children(VotingModal)}
    <VotingModal
      open={votingOpen}
      voting={initialDetail.voting}
      onSave={saveVoting}
      onReset={confirmRemovingVotes}
      onClose={() => (votingOpen = false)}
    />
  {/snippet}
</LazyModal>

<LazyModal
  open={activityOpen}
  load={() => import('./ActivityModal.svelte')}
  onFail={() => (activityOpen = false)}
>
  {#snippet children(ActivityModal)}
    <ActivityModal open={activityOpen} boardId={board.id} onClose={() => (activityOpen = false)} />
  {/snippet}
</LazyModal>

<LazyModal
  open={archiveOpen}
  load={() => import('./ArchiveModal.svelte')}
  onFail={() => (archiveOpen = false)}
>
  {#snippet children(ArchiveModal)}
    <ArchiveModal
      open={archiveOpen}
      boardId={board.id}
      onRestore={readOnly ? undefined : (entry) => setArchived(entry, false)}
      onEdit={(entry) => {
        archiveOpen = false;
        if (isContainerType(entry.type)) void goto(boardHref(entry.id));
        else void openEntry(entry);
      }}
      onClose={() => (archiveOpen = false)}
    />
  {/snippet}
</LazyModal>

<LazyModal
  open={saveTemplateOpen}
  load={() => import('./SaveTemplateModal.svelte')}
  onFail={() => (saveTemplateOpen = false)}
>
  {#snippet children(SaveTemplateModal)}
    <SaveTemplateModal
      open={saveTemplateOpen}
      boardTitle={board.title}
      columnTitles={columns.map((c) => c.title)}
      entryCount={allEntries.length}
      canShare={hasOtherUsers}
      onSave={saveTemplate}
      onClose={() => (saveTemplateOpen = false)}
    />
  {/snippet}
</LazyModal>

<LazyModal
  open={convertTarget !== null}
  load={() => import('./ConvertModal.svelte')}
  onFail={() => (convertTarget = null)}
>
  {#snippet children(ConvertModal)}
    <ConvertModal
      open={convertTarget !== null}
      sourceType={convertTarget?.type ?? 'board'}
      title={convertTarget?.title ?? ''}
      entryCount={convertTarget?.entryCount ?? 0}
      columnCount={convertTarget?.columnCount ?? 0}
      {templates}
      onConvert={convert}
      onClose={() => (convertTarget = null)}
    />
  {/snippet}
</LazyModal>

<ConfirmDialog
  open={pendingConfirm !== null}
  title={pendingConfirm?.title ?? ''}
  message={pendingConfirm?.message ?? ''}
  confirmLabel={pendingConfirm?.confirmLabel ?? m.confirm()}
  alternativeLabel={pendingConfirm?.alternative?.label}
  destructive={pendingConfirm?.alternative === undefined}
  onConfirm={() => {
    const action = pendingConfirm?.action;
    pendingConfirm = null;
    void action?.();
  }}
  onAlternative={() => {
    const action = pendingConfirm?.alternative?.action;
    pendingConfirm = null;
    void action?.();
  }}
  onCancel={() => (pendingConfirm = null)}
/>
