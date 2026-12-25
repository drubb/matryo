<script lang="ts">
  import { getContext, tick } from 'svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { BookmarkPlus, Columns3, LayoutGrid, Pencil, Plus, Star, X } from '@lucide/svelte';
  import type {
    BoardDetail,
    BoardTemplate,
    BoardTreeNode,
    CascadeStats,
    ColumnWithEntries,
    EntrySummary,
    EntryType,
  } from '#lib/types.js';
  import {
    getActiveDrag,
    isSelfOrDescendantBoard,
    KEYBOARD_DND_CONTEXT,
    setActiveDrag,
    type ColumnDropTarget,
    type EntryDropMode,
    type EntryDropTarget,
    type KeyboardDragController,
    type KeyboardDragItem,
  } from '#lib/dnd.js';
  import { apiRequest } from '#lib/api.js';
  import Column from './Column.svelte';
  import EntryCard from './EntryCard.svelte';
  import CreateEntryForm from './CreateEntryForm.svelte';
  import EntryModal, { type EditableEntry } from './EntryModal.svelte';
  import SaveTemplateModal from './SaveTemplateModal.svelte';
  import ConvertModal from './ConvertModal.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import Toast from './Toast.svelte';

  let {
    initialDetail,
    boardTree,
    templates = [],
  }: {
    initialDetail: BoardDetail;
    boardTree: BoardTreeNode[];
    templates?: BoardTemplate[];
  } = $props();

  // Local reactive copy for snappy optimistic DnD updates
  let board = $state<BoardDetail['board']>({
    id: 'root',
    columnId: null,
    type: 'board',
    title: '',
    description: '',
    createdAt: '',
    updatedAt: '',
  });
  let columns = $state<ColumnWithEntries[]>([]);
  let isCollection = $derived(board.type === 'collection');
  let collectionColumn = $derived(isCollection ? (columns[0] ?? null) : null);

  $effect(() => {
    board = initialDetail.board;
    columns = initialDetail.columns;
  });

  // Add column inline form
  let addingColumn = $state(false);
  let newColumnTitle = $state('');
  let newColInput = $state<HTMLInputElement | null>(null);
  let creatingCol = $state(false);

  $effect(() => {
    if (addingColumn && newColInput) newColInput.focus();
  });

  // Drag state
  let draggedEntryId = $state<string | null>(null);
  let entryDropTarget = $state<EntryDropTarget | null>(null);
  let draggedColumnId = $state<string | null>(null);
  let columnDropTarget = $state<ColumnDropTarget | null>(null);

  // Modals & toast
  let editingEntry = $state<EditableEntry | null>(null);
  let saveTemplateOpen = $state(false);

  const kbDnd = getContext<KeyboardDragController | undefined>(KEYBOARD_DND_CONTEXT);
  let kbSnapshot: ColumnWithEntries[] | null = null;
  let kbDropColIdx = $state(0);
  let kbDropPos = $state(0);

  let localColumnOptions = $derived(
    columns.map((c) => ({ id: c.id, title: c.title, itemCount: c.entries.length })),
  );

  let editingEntryLocation = $derived.by(() => {
    if (!editingEntry || editingEntry.isRoot || editingEntry.id === board.id) {
      return { columnId: null, index: 0 };
    }
    const found = findEntry(editingEntry.id);
    return found ? { columnId: found.column.id, index: found.index } : { columnId: null, index: 0 };
  });
  let convertTarget = $state<{
    id: string;
    type: 'board' | 'collection';
    title: string;
    entryCount: number;
    columnCount: number;
  } | null>(null);
  let pendingConfirm = $state<{
    title: string;
    message: string;
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);

  let toast = $state<{ message: string; tone: 'error' | 'success' | 'info' } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let highlightedColumnId = $state<string | null>(null);
  let highlightedEntryId = $state<string | null>(null);
  let highlightTimer: ReturnType<typeof setTimeout> | null = null;

  // Scroll & subtly highlight a column (#col-<id>) or entry (#entry-<id>) when the URL hash changes
  let lastHandledHash = '';

  $effect(() => {
    const hash = page.url.hash;
    if (!hash) {
      lastHandledHash = '';
      return;
    }
    if (hash === lastHandledHash) return;

    let targetKind: 'col' | 'entry' | null = null;
    let targetId = '';
    if (hash.startsWith('#col-')) {
      targetKind = 'col';
      targetId = hash.slice(5);
      if (!columns.some((c) => c.id === targetId)) return;
    } else if (hash.startsWith('#entry-')) {
      targetKind = 'entry';
      targetId = hash.slice(7);
      if (!findEntry(targetId)) return;
    } else {
      return;
    }

    let cancelled = false;
    void tick().then(() => {
      requestAnimationFrame(() => {
        if (cancelled) return;
        const el = document.getElementById(`${targetKind}-${targetId}`);
        if (!el) return;
        lastHandledHash = hash;
        el.scrollIntoView({
          behavior: 'smooth',
          inline: 'center',
          block: targetKind === 'col' ? 'nearest' : 'center',
        });
        if (targetKind === 'col') {
          highlightedColumnId = targetId;
          highlightedEntryId = null;
          if (highlightTimer) clearTimeout(highlightTimer);
          highlightTimer = setTimeout(() => {
            highlightedColumnId = null;
          }, 1600);
        } else {
          highlightedEntryId = targetId;
          highlightedColumnId = null;
          if (highlightTimer) clearTimeout(highlightTimer);
          highlightTimer = setTimeout(() => {
            highlightedEntryId = null;
          }, 1800);
        }
      });
    });

    return () => {
      cancelled = true;
    };
  });

  function showToast(message: string, tone: 'error' | 'success' | 'info' = 'error') {
    toast = { message, tone };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast = null;
    }, 3600);
  }

  function clearDragState() {
    draggedEntryId = null;
    entryDropTarget = null;
    draggedColumnId = null;
    columnDropTarget = null;
    setActiveDrag(null);
  }

  function cloneColumns(): ColumnWithEntries[] {
    return columns.map((c) => ({ ...c, entries: c.entries.map((e) => ({ ...e })) }));
  }

  function findEntry(entryId: string): { column: ColumnWithEntries; entry: EntrySummary; index: number } | null {
    for (const col of columns) {
      const idx = col.entries.findIndex((e) => e.id === entryId);
      if (idx !== -1) return { column: col, entry: col.entries[idx], index: idx };
    }
    return null;
  }

  async function refreshAll() {
    await invalidateAll();
  }

  // --- Board / Entry Actions ---
  async function handleAddColumn(e: SubmitEvent) {
    e.preventDefault();
    const title = newColumnTitle.trim();
    if (!title || creatingCol) return;
    creatingCol = true;
    try {
      const col = await apiRequest<ColumnWithEntries>(`/api/boards/${board.id}/columns`, {
        method: 'POST',
        body: JSON.stringify({ title }),
      });
      columns = [...columns, col];
      newColumnTitle = '';
      addingColumn = false;
      await refreshAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create column');
    } finally {
      creatingCol = false;
    }
  }

  async function handleToggleFavoriteBoard() {
    const next = !board.isFavorite;
    const prev = board.isFavorite;
    board = { ...board, isFavorite: next };
    try {
      await apiRequest(`/api/entries/${board.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: next }),
      });
      await refreshAll();
    } catch (err) {
      board = { ...board, isFavorite: prev };
      showToast(err instanceof Error ? err.message : 'Failed to update favorite');
    }
  }

  async function handleToggleFavoriteColumn(column: ColumnWithEntries) {
    const next = !column.isFavorite;
    const prev = cloneColumns();
    columns = columns.map((c) => (c.id === column.id ? { ...c, isFavorite: next } : c));
    try {
      await apiRequest(`/api/columns/${column.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: next }),
      });
      await refreshAll();
    } catch (err) {
      columns = prev;
      showToast(err instanceof Error ? err.message : 'Failed to update favorite');
    }
  }

  async function handleToggleFavoriteEntry(entry: EntrySummary) {
    const next = !entry.isFavorite;
    const prev = cloneColumns();
    columns = columns.map((c) => ({
      ...c,
      entries: c.entries.map((e) => (e.id === entry.id ? { ...e, isFavorite: next } : e)),
    }));
    try {
      await apiRequest(`/api/entries/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: next }),
      });
      await refreshAll();
    } catch (err) {
      columns = prev;
      showToast(err instanceof Error ? err.message : 'Failed to update favorite');
    }
  }

  async function handleRenameColumn(columnId: string, title: string) {
    const prev = cloneColumns();
    columns = columns.map((c) => (c.id === columnId ? { ...c, title } : c));
    try {
      await apiRequest(`/api/columns/${columnId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      });
      await refreshAll();
    } catch (err) {
      columns = prev;
      showToast(err instanceof Error ? err.message : 'Failed to rename column');
    }
  }

  async function promptDeleteColumn(column: ColumnWithEntries) {
    let stats: CascadeStats | null = null;
    try {
      stats = await apiRequest<CascadeStats>(`/api/columns/${column.id}/stats`);
    } catch {
      stats = null;
    }

    let message: string;
    if (!stats) {
      message = `Could not count the contents of “${column.title}”. Deleting this column will permanently delete everything inside it. Continue?`;
    } else {
      const total = stats.cards + stats.boards;
      message =
        total === 0
          ? `Delete the empty column “${column.title}”?`
          : `Delete “${column.title}”? This will permanently remove ${stats.cards} ${stats.cards === 1 ? 'item' : 'items'} and ${stats.boards} ${stats.boards === 1 ? 'nested board/collection' : 'nested boards/collections'}.`;
    }

    pendingConfirm = {
      title: 'Delete column?',
      message,
      confirmLabel: 'Delete column',
      action: async () => {
        const prev = cloneColumns();
        columns = columns.filter((c) => c.id !== column.id);
        try {
          await apiRequest(`/api/columns/${column.id}`, { method: 'DELETE' });
          await refreshAll();
        } catch (err) {
          columns = prev;
          showToast(err instanceof Error ? err.message : 'Failed to delete column');
        }
      },
    };
  }

  async function handleCreateEntry(
    columnId: string,
    payload: {
      type: EntryType;
      title: string;
      description: string;
      templateId?: string | null;
      url?: string | null;
      previewImage?: string | null;
      siteName?: string | null;
      embedUrl?: string | null;
    },
  ) {
    try {
      const created = await apiRequest<EntrySummary>(`/api/columns/${columnId}/entries`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      columns = columns.map((c) =>
        c.id === columnId ? { ...c, entries: [...c.entries, created] } : c,
      );
      if (payload.type === 'board' || payload.type === 'collection') {
        await refreshAll();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create entry');
      throw err;
    }
  }

  async function handleSaveTemplate(payload: { name: string; description: string }) {
    const saved = await apiRequest<BoardTemplate>('/api/templates', {
      method: 'POST',
      body: JSON.stringify({
        boardId: board.id,
        name: payload.name,
        description: payload.description,
      }),
    });
    showToast(`Saved template “${saved.name}”`, 'success');
    await refreshAll();
  }

  async function openConvertForEntry(entry: { id: string; type: EntryType; title: string }) {
    if (entry.type !== 'board' && entry.type !== 'collection') return;
    if (entry.id === 'root') return;
    if (entry.id === board.id) {
      convertTarget = {
        id: board.id,
        type: board.type,
        title: board.title,
        entryCount: columns.reduce((sum, c) => sum + c.entries.length, 0),
        columnCount: columns.length,
      };
      return;
    }
    try {
      const detail = await apiRequest<BoardDetail>(`/api/boards/${entry.id}`);
      convertTarget = {
        id: detail.board.id,
        type: detail.board.type,
        title: detail.board.title,
        entryCount: detail.columns.reduce((sum, c) => sum + c.entries.length, 0),
        columnCount: detail.columns.length,
      };
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load entry details');
    }
  }

  async function handleConvert(payload: {
    targetType: 'board' | 'collection';
    templateId?: string | null;
  }) {
    if (!convertTarget) return;
    const targetId = convertTarget.id;
    const updated = await apiRequest<BoardDetail>(`/api/entries/${targetId}/convert`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (targetId === board.id) {
      board = updated.board;
      columns = updated.columns;
    }
    showToast(
      `Converted “${updated.board.title}” to ${payload.targetType}`,
      'success',
    );
    await refreshAll();
  }

  async function handleSaveEntryModal(patch: {
    title: string;
    description: string;
    targetBoardId?: string;
    columnId?: string;
    position?: number;
    url?: string | null;
    previewImage?: string | null;
    siteName?: string | null;
    embedUrl?: string | null;
  }) {
    if (!editingEntry) return;
    const target = editingEntry;
    const updated = await apiRequest<EntrySummary>(`/api/entries/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });

    if (target.isRoot || target.id === board.id) {
      board = { ...board, title: updated.title, description: updated.description };
    } else if (patch.targetBoardId && patch.targetBoardId !== board.id) {
      columns = columns.map((c) => ({
        ...c,
        entries: c.entries.filter((e) => e.id !== target.id),
      }));
      showToast(`Moved “${updated.title}”`, 'success');
    } else if (patch.columnId && !columns.some((c) => c.id === patch.columnId)) {
      columns = columns.map((c) => ({
        ...c,
        entries: c.entries.filter((e) => e.id !== target.id),
      }));
      showToast(`Moved “${updated.title}”`, 'success');
    } else if (patch.columnId && patch.position !== undefined) {
      // Update fields locally and move within current board
      columns = columns.map((c) => ({
        ...c,
        entries: c.entries.map((e) => (e.id === target.id ? { ...e, ...updated, columnId: e.columnId } : e)),
      }));
    } else {
      columns = columns.map((c) => ({
        ...c,
        entries: c.entries.map((e) => (e.id === target.id ? updated : e)),
      }));
    }
    await refreshAll();
  }

  async function focusBoardHandle(kind: 'entry' | 'column', id: string) {
    await tick();
    const selector =
      kind === 'column' ? `[data-drag-handle="column:${id}"]` : `[data-drag-handle="entry:${id}"]`;
    const el = document.querySelector<HTMLButtonElement>(selector);
    el?.focus({ preventScroll: false });
  }

  function updateSidebarInsertIndicator(colIdx: number, pos: number) {
    const col = columns[colIdx];
    if (!col) {
      entryDropTarget = null;
      return;
    }
    kbDropColIdx = colIdx;
    const clampedPos = Math.max(0, Math.min(pos, col.entries.length));
    kbDropPos = clampedPos;
    if (clampedPos < col.entries.length) {
      entryDropTarget = { columnId: col.id, entryId: col.entries[clampedPos].id, mode: 'before' };
    } else {
      entryDropTarget = { columnId: col.id, entryId: null, mode: 'after' };
    }
  }

  function startEntryKeyboardDrag(entry: EntrySummary) {
    if (!kbDnd) return;
    const found = findEntry(entry.id);
    if (!found) return;
    const colIdx = columns.findIndex((c) => c.id === found.column.id);
    if (colIdx === -1) return;
    kbSnapshot = cloneColumns();
    kbDnd.start({
      kind: 'entry',
      id: entry.id,
      title: entry.title,
      entryType: entry.type,
      origin: 'board',
      originBoardId: board.id,
      originColumnId: found.column.id,
      originIndex: found.index,
    });
  }

  function startColumnKeyboardDrag(column: ColumnWithEntries) {
    if (!kbDnd) return;
    const idx = columns.findIndex((c) => c.id === column.id);
    if (idx === -1) return;
    kbSnapshot = cloneColumns();
    kbDnd.start({
      kind: 'column',
      id: column.id,
      title: column.title,
      origin: 'board',
      originBoardId: board.id,
      originColumnId: null,
      originIndex: idx,
    });
  }

  function moveEntryOptimistic(entryId: string, destColumnId: string, destPosition: number): boolean {
    const source = findEntry(entryId);
    if (!source) return false;
    const moved: EntrySummary = { ...source.entry, columnId: destColumnId };
    columns = columns.map((c) => {
      if (c.id === source.column.id && c.id === destColumnId) {
        const list = c.entries.filter((item) => item.id !== entryId);
        const pos = Math.max(0, Math.min(destPosition, list.length));
        list.splice(pos, 0, moved);
        return { ...c, entries: list.map((item, i) => ({ ...item, position: i })) };
      }
      if (c.id === source.column.id) {
        return {
          ...c,
          entries: c.entries
            .filter((item) => item.id !== entryId)
            .map((item, i) => ({ ...item, position: i })),
        };
      }
      if (c.id === destColumnId) {
        const list = [...c.entries];
        const pos = Math.max(0, Math.min(destPosition, list.length));
        list.splice(pos, 0, moved);
        return { ...c, entries: list.map((item, i) => ({ ...item, position: i })) };
      }
      return c;
    });
    return true;
  }

  $effect(() => {
    if (!kbDnd) return;
    return kbDnd.registerBoardBridge({
      enterFromSidebar(item: KeyboardDragItem) {
        if (item.kind !== 'entry' || columns.length === 0) return false;
        const isContainer = item.entryType === 'board' || item.entryType === 'collection';
        if (isContainer && isSelfOrDescendantBoard(boardTree, item.id, board.id)) {
          return false;
        }
        updateSidebarInsertIndicator(0, 0);
        const targetCol = columns[0];
        kbDnd.announce(
          isCollection
            ? `Ready to drop ${item.title} in ${board.title} at position 1 of ${targetCol.entries.length + 1}.`
            : `Ready to drop ${item.title} in column ${targetCol.title} at position 1 of ${targetCol.entries.length + 1}.`,
        );
        return true;
      },
      handleBoardArrow(key) {
        const active = kbDnd.active;
        if (!active) return false;

        // Column drag on this board
        if (active.kind === 'column') {
          const idx = columns.findIndex((c) => c.id === active.id);
          if (idx === -1) return false;
          if (key === 'ArrowLeft' && idx > 0) {
            const list = [...columns];
            const [col] = list.splice(idx, 1);
            list.splice(idx - 1, 0, col);
            columns = list.map((c, i) => ({ ...c, position: i }));
            void focusBoardHandle('column', active.id);
            kbDnd.announce(`Moved column ${col.title} to position ${idx} of ${columns.length}.`);
            return true;
          }
          if (key === 'ArrowRight' && idx < columns.length - 1) {
            const list = [...columns];
            const [col] = list.splice(idx, 1);
            list.splice(idx + 1, 0, col);
            columns = list.map((c, i) => ({ ...c, position: i }));
            void focusBoardHandle('column', active.id);
            kbDnd.announce(`Moved column ${col.title} to position ${idx + 2} of ${columns.length}.`);
            return true;
          }
          return true;
        }

        // Entry dragged from sidebar onto this board (drop indicator mode)
        if (active.origin === 'sidebar' || !findEntry(active.id)) {
          const col = columns[kbDropColIdx];
          if (!col) return false;
          if (key === 'ArrowUp') {
            updateSidebarInsertIndicator(kbDropColIdx, kbDropPos - 1);
            kbDnd.announce(
              `Drop position ${kbDropPos + 1} of ${col.entries.length + 1}${isCollection ? '' : ` in ${col.title}`}.`,
            );
            return true;
          }
          if (key === 'ArrowDown') {
            updateSidebarInsertIndicator(kbDropColIdx, kbDropPos + 1);
            kbDnd.announce(
              `Drop position ${kbDropPos + 1} of ${col.entries.length + 1}${isCollection ? '' : ` in ${col.title}`}.`,
            );
            return true;
          }
          if (key === 'ArrowLeft') {
            if (kbDropColIdx > 0 && !isCollection) {
              const prevCol = columns[kbDropColIdx - 1];
              updateSidebarInsertIndicator(
                kbDropColIdx - 1,
                Math.min(kbDropPos, prevCol.entries.length),
              );
              kbDnd.announce(
                `Drop position ${kbDropPos + 1} of ${prevCol.entries.length + 1} in ${prevCol.title}.`,
              );
            } else {
              entryDropTarget = null;
              kbDnd.enterSidebarFromBoard(active);
            }
            return true;
          }
          if (key === 'ArrowRight') {
            if (!isCollection && kbDropColIdx < columns.length - 1) {
              const nextCol = columns[kbDropColIdx + 1];
              updateSidebarInsertIndicator(
                kbDropColIdx + 1,
                Math.min(kbDropPos, nextCol.entries.length),
              );
              kbDnd.announce(
                `Drop position ${kbDropPos + 1} of ${nextCol.entries.length + 1} in ${nextCol.title}.`,
              );
            }
            return true;
          }
          return true;
        }

        // In-board entry drag (live preview reordering)
        const source = findEntry(active.id);
        if (!source) return false;
        const colIdx = columns.findIndex((c) => c.id === source.column.id);
        if (colIdx === -1) return false;

        if (key === 'ArrowUp' && source.index > 0) {
          moveEntryOptimistic(active.id, source.column.id, source.index - 1);
          void focusBoardHandle('entry', active.id);
          kbDnd.announce(
            `Moved ${active.title} to position ${source.index} of ${source.column.entries.length}${isCollection ? '' : ` in ${source.column.title}`}.`,
          );
          return true;
        }
        if (key === 'ArrowDown' && source.index < source.column.entries.length - 1) {
          moveEntryOptimistic(active.id, source.column.id, source.index + 1);
          void focusBoardHandle('entry', active.id);
          kbDnd.announce(
            `Moved ${active.title} to position ${source.index + 2} of ${source.column.entries.length}${isCollection ? '' : ` in ${source.column.title}`}.`,
          );
          return true;
        }
        if (key === 'ArrowLeft') {
          if (!isCollection && colIdx > 0) {
            const destCol = columns[colIdx - 1];
            const destPos = Math.min(source.index, destCol.entries.length);
            moveEntryOptimistic(active.id, destCol.id, destPos);
            void focusBoardHandle('entry', active.id);
            kbDnd.announce(
              `Moved ${active.title} to ${destCol.title}, position ${destPos + 1} of ${destCol.entries.length + 1}.`,
            );
          } else {
            // Crossing left from first column (or collection) jumps into sidebar drop mode!
            if (kbSnapshot) {
              columns = kbSnapshot;
              kbSnapshot = null;
            }
            kbDnd.enterSidebarFromBoard(active);
          }
          return true;
        }
        if (key === 'ArrowRight' && !isCollection && colIdx < columns.length - 1) {
          const destCol = columns[colIdx + 1];
          const destPos = Math.min(source.index, destCol.entries.length);
          moveEntryOptimistic(active.id, destCol.id, destPos);
          void focusBoardHandle('entry', active.id);
          kbDnd.announce(
            `Moved ${active.title} to ${destCol.title}, position ${destPos + 1} of ${destCol.entries.length + 1}.`,
          );
          return true;
        }
        return true;
      },
      async commitBoardDrop() {
        const active = kbDnd.active;
        if (!active) return;

        if (active.kind === 'column') {
          const idx = columns.findIndex((c) => c.id === active.id);
          const prev = kbSnapshot;
          kbSnapshot = null;
          if (idx === -1 || idx === active.originIndex) {
            void focusBoardHandle('column', active.id);
            kbDnd.announce(`${active.title} stayed in position ${active.originIndex + 1}.`);
            return;
          }
          try {
            await apiRequest(`/api/columns/${active.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ position: idx }),
            });
            await refreshAll();
            kbDnd.announce(`Dropped column ${active.title} at position ${idx + 1}.`);
            void focusBoardHandle('column', active.id);
          } catch (err) {
            if (prev) columns = prev;
            showToast(err instanceof Error ? err.message : 'Failed to reorder column');
          }
          return;
        }

        // Sidebar item dropped onto this board
        if (active.origin === 'sidebar' || !findEntry(active.id)) {
          const col = columns[kbDropColIdx];
          const pos = kbDropPos;
          entryDropTarget = null;
          kbSnapshot = null;
          if (!col) return;
          try {
            await apiRequest(`/api/entries/${active.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ columnId: col.id, position: pos }),
            });
            showToast(
              isCollection
                ? `Moved “${active.title}” into “${board.title}”`
                : `Moved “${active.title}” into “${col.title}”`,
              'success',
            );
            await refreshAll();
            kbDnd.announce(`Dropped ${active.title} at position ${pos + 1}.`);
            void focusBoardHandle('entry', active.id);
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Failed to move entry');
          }
          return;
        }

        // In-board entry commit
        const source = findEntry(active.id);
        const prev = kbSnapshot;
        kbSnapshot = null;
        if (!source) return;
        if (
          source.column.id === active.originColumnId &&
          source.index === active.originIndex
        ) {
          void focusBoardHandle('entry', active.id);
          kbDnd.announce(`${active.title} stayed in position ${active.originIndex + 1}.`);
          return;
        }
        try {
          await apiRequest(`/api/entries/${active.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ columnId: source.column.id, position: source.index }),
          });
          await refreshAll();
          kbDnd.announce(
            `Dropped ${active.title} at position ${source.index + 1}${isCollection ? '' : ` in ${source.column.title}`}.`,
          );
          void focusBoardHandle('entry', active.id);
        } catch (err) {
          if (prev) columns = prev;
          showToast(err instanceof Error ? err.message : 'Failed to move entry');
        }
      },
      cancelBoardDrag() {
        entryDropTarget = null;
        if (kbSnapshot) {
          columns = kbSnapshot;
          kbSnapshot = null;
        }
      },
      focusBoardHandle(kind, id) {
        void focusBoardHandle(kind, id);
      },
    });
  });

  async function promptDeleteEntry(entry: { id: string; type: EntryType; title: string }) {
    let message = `Delete the ${entry.type === 'link' ? 'link' : 'card'} “${entry.title}”? This cannot be undone.`;
    const isContainer = entry.type === 'board' || entry.type === 'collection';
    if (isContainer) {
      const label = entry.type === 'collection' ? 'collection' : 'board';
      let stats: CascadeStats | null = null;
      try {
        stats = await apiRequest<CascadeStats>(`/api/entries/${entry.id}/stats`);
      } catch {
        stats = null;
      }
      if (!stats) {
        message = `Could not count the contents of “${entry.title}”. Deleting this ${label} will permanently delete everything inside it. Continue?`;
      } else {
        const total = stats.cards + stats.boards;
        message =
          total === 0
            ? `Delete the empty ${label} “${entry.title}”?`
            : `Delete the ${label} “${entry.title}” along with ${stats.cards} ${stats.cards === 1 ? 'item' : 'items'} and ${stats.boards} ${stats.boards === 1 ? 'nested board/collection' : 'nested boards/collections'} inside it?`;
      }
    }

    const deletingCurrentBoard = entry.id === board.id;
    const parentBoardHref = (() => {
      const ancestorContainers = initialDetail.breadcrumbs.filter(
        (b) => (b.kind === 'board' || b.kind === 'collection') && b.id !== board.id,
      );
      const parent = ancestorContainers[ancestorContainers.length - 1];
      return !parent || parent.id === 'root' ? '/' : `/boards/${parent.id}`;
    })();

    pendingConfirm = {
      title:
        entry.type === 'collection'
          ? 'Delete collection?'
          : entry.type === 'board'
            ? 'Delete board?'
            : entry.type === 'link'
              ? 'Delete link?'
              : 'Delete card?',
      message,
      confirmLabel: 'Delete',
      action: async () => {
        const prev = cloneColumns();
        if (!deletingCurrentBoard) {
          columns = columns.map((c) => ({
            ...c,
            entries: c.entries.filter((e) => e.id !== entry.id),
          }));
        }
        try {
          await apiRequest(`/api/entries/${entry.id}`, { method: 'DELETE' });
          if (deletingCurrentBoard) {
            await goto(parentBoardHref, { invalidateAll: true });
          } else {
            await refreshAll();
          }
        } catch (err) {
          if (!deletingCurrentBoard) columns = prev;
          showToast(err instanceof Error ? err.message : 'Failed to delete entry');
        }
      },
    };
  }

  // --- Drag & Drop Handlers (Entries) ---
  function onEntryDragStart(entry: EntrySummary, e: DragEvent) {
    draggedEntryId = entry.id;
    draggedColumnId = null;
    setActiveDrag({ kind: 'entry', id: entry.id });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-matryo-entry', entry.id);
      e.dataTransfer.setData('text/plain', entry.title);
    }
  }

  function onEntryDragOver(target: EntrySummary, mode: EntryDropMode) {
    const active = getActiveDrag();
    const activeId = draggedEntryId || (active?.kind === 'entry' ? active.id : null);
    if (!activeId || !target.columnId) return;
    if (activeId === target.id && mode === 'nest') return;
    if (mode === 'nest' && isSelfOrDescendantBoard(boardTree, activeId, target.id)) return;
    entryDropTarget = { columnId: target.columnId, entryId: target.id, mode };
  }

  function onColumnAreaDragOver(columnId: string) {
    const active = getActiveDrag();
    const activeId = draggedEntryId || (active?.kind === 'entry' ? active.id : null);
    if (!activeId) return;
    if (isSelfOrDescendantBoard(boardTree, activeId, board.id)) return;
    entryDropTarget = { columnId, entryId: null, mode: 'after' };
  }

  async function onEntryDrop(target: EntrySummary, mode: EntryDropMode, e: DragEvent) {
    const entryId = draggedEntryId || e.dataTransfer?.getData('application/x-matryo-entry');
    clearDragState();
    if (!entryId || !target.columnId) return;
    if (entryId === target.id) return;

    const source = findEntry(entryId);

    // Nest inside sub-board or collection! (Works for both in-board and sidebar drags)
    if (mode === 'nest' && (target.type === 'board' || target.type === 'collection')) {
      if (isSelfOrDescendantBoard(boardTree, entryId, target.id)) return;
      const prev = cloneColumns();
      if (source) {
        columns = columns.map((c) => ({
          ...c,
          entries: c.entries
            .filter((item) => item.id !== entryId)
            .map((item) => {
              if (item.id !== target.id) return item;
              const movedIsContainer =
                source.entry.type === 'board' || source.entry.type === 'collection';
              return {
                ...item,
                cardCount: (item.cardCount ?? 0) + (movedIsContainer ? 0 : 1),
                boardCount: (item.boardCount ?? 0) + (movedIsContainer ? 1 : 0),
              };
            }),
        }));
      }

      try {
        await apiRequest(`/api/entries/${entryId}`, {
          method: 'PATCH',
          body: JSON.stringify({ targetBoardId: target.id }),
        });
        showToast(
          source
            ? `Moved “${source.entry.title}” into “${target.title}”`
            : `Moved item into “${target.title}”`,
          'success',
        );
        await refreshAll();
      } catch (err) {
        columns = prev;
        showToast(err instanceof Error ? err.message : 'Could not move entry into board');
      }
      return;
    }

    // Reorder / move across columns relative to `target` (supports sidebar drags too!)
    const destCol = columns.find((c) => c.id === target.columnId);
    if (!destCol) return;

    if (!source && isSelfOrDescendantBoard(boardTree, entryId, board.id)) return;

    const withoutDragged = destCol.entries.filter((item) => item.id !== entryId);
    const targetIdx = withoutDragged.findIndex((item) => item.id === target.id);
    const insertIdx = targetIdx === -1 ? withoutDragged.length : targetIdx + (mode === 'after' ? 1 : 0);

    if (!source) {
      try {
        await apiRequest(`/api/entries/${entryId}`, {
          method: 'PATCH',
          body: JSON.stringify({ columnId: destCol.id, position: insertIdx }),
        });
        showToast(`Moved item into “${destCol.title}”`, 'success');
        await refreshAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to move entry');
      }
      return;
    }

    await commitEntryMove(entryId, destCol.id, insertIdx);
  }

  async function onColumnAreaDrop(columnId: string, e: DragEvent) {
    const entryId = draggedEntryId || e.dataTransfer?.getData('application/x-matryo-entry');
    clearDragState();
    if (!entryId) return;

    const destCol = columns.find((c) => c.id === columnId);
    if (!destCol) return;

    const source = findEntry(entryId);
    if (!source) {
      if (isSelfOrDescendantBoard(boardTree, entryId, board.id)) return;
      try {
        await apiRequest(`/api/entries/${entryId}`, {
          method: 'PATCH',
          body: JSON.stringify({ columnId, position: destCol.entries.length }),
        });
        showToast(`Moved item into “${destCol.title}”`, 'success');
        await refreshAll();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to move entry');
      }
      return;
    }

    const withoutDragged = destCol.entries.filter((item) => item.id !== entryId);
    await commitEntryMove(entryId, columnId, withoutDragged.length);
  }

  async function commitEntryMove(entryId: string, destColumnId: string, destPosition: number) {
    const source = findEntry(entryId);
    if (!source) return;
    if (source.column.id === destColumnId && source.index === destPosition) return;

    const prev = cloneColumns();
    const moved: EntrySummary = { ...source.entry, columnId: destColumnId };

    columns = columns.map((c) => {
      if (c.id === source.column.id && c.id === destColumnId) {
        const list = c.entries.filter((item) => item.id !== entryId);
        list.splice(destPosition, 0, moved);
        return { ...c, entries: list.map((item, i) => ({ ...item, position: i })) };
      }
      if (c.id === source.column.id) {
        return {
          ...c,
          entries: c.entries
            .filter((item) => item.id !== entryId)
            .map((item, i) => ({ ...item, position: i })),
        };
      }
      if (c.id === destColumnId) {
        const list = [...c.entries];
        list.splice(destPosition, 0, moved);
        return { ...c, entries: list.map((item, i) => ({ ...item, position: i })) };
      }
      return c;
    });

    try {
      await apiRequest(`/api/entries/${entryId}`, {
        method: 'PATCH',
        body: JSON.stringify({ columnId: destColumnId, position: destPosition }),
      });
      await refreshAll();
    } catch (err) {
      columns = prev;
      showToast(err instanceof Error ? err.message : 'Failed to move entry');
    }
  }

  // --- Drag & Drop Handlers (Columns) ---
  function onColumnDragStart(columnId: string, e: DragEvent) {
    draggedColumnId = columnId;
    draggedEntryId = null;
    setActiveDrag({ kind: 'column', id: columnId, boardId: board.id });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-matryo-column', columnId);
    }
  }

  function onColumnDragOver(targetColId: string, side: 'left' | 'right') {
    const active = getActiveDrag();
    const activeColId = draggedColumnId || (active?.kind === 'column' ? active.id : null);
    if (!activeColId || activeColId === targetColId) return;
    if (!columns.some((c) => c.id === activeColId)) return;
    columnDropTarget = { columnId: targetColId, side };
  }

  async function commitColumnMove(colId: string, insertIdx: number) {
    const currentIdx = columns.findIndex((c) => c.id === colId);
    if (currentIdx === -1) return;
    const clampedIdx = Math.max(0, Math.min(insertIdx, columns.length - 1));
    if (clampedIdx === currentIdx) return;

    const prev = cloneColumns();
    const without = columns.filter((c) => c.id !== colId);
    const moving = columns[currentIdx];
    without.splice(clampedIdx, 0, moving);
    columns = without.map((c, i) => ({ ...c, position: i }));

    try {
      await apiRequest(`/api/columns/${colId}`, {
        method: 'PATCH',
        body: JSON.stringify({ position: clampedIdx }),
      });
      await refreshAll();
    } catch (err) {
      columns = prev;
      showToast(err instanceof Error ? err.message : 'Failed to reorder column');
    }
  }

  async function onColumnDrop(targetColId: string, side: 'left' | 'right', e: DragEvent) {
    const colId = draggedColumnId || e.dataTransfer?.getData('application/x-matryo-column');
    clearDragState();
    if (!colId || colId === targetColId) return;

    const currentIdx = columns.findIndex((c) => c.id === colId);
    if (currentIdx === -1) return;

    const without = columns.filter((c) => c.id !== colId);
    const targetIdx = without.findIndex((c) => c.id === targetColId);
    const insertIdx = targetIdx === -1 ? without.length : targetIdx + (side === 'right' ? 1 : 0);
    await commitColumnMove(colId, insertIdx);
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  <!-- Board heading & description -->
  <div class="flex shrink-0 items-start justify-between gap-4 px-5 pt-4 pb-3">
    <div class="min-w-0">
      <div class="flex items-center gap-2">
        {#if isCollection}
          <span class="inline-flex shrink-0" title="Collection">
            <LayoutGrid class="h-5 w-5 text-[var(--accent)]" />
          </span>
        {/if}
        <h1 class="truncate text-xl font-bold tracking-tight text-[var(--text-primary)]">
          {board.title}
        </h1>
        <button
          type="button"
          onclick={handleToggleFavoriteBoard}
          aria-label={board.isFavorite
            ? `Remove ${board.title} from favorites`
            : `Add ${board.title} to favorites`}
          aria-pressed={Boolean(board.isFavorite)}
          title={board.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-muted)] {board.isFavorite
            ? 'text-[var(--star)]'
            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
        >
          <Star class="h-4 w-4 {board.isFavorite ? 'fill-current' : ''}" />
        </button>
        <button
          type="button"
          onclick={() =>
            (editingEntry = {
              id: board.id,
              type: board.type,
              title: board.title,
              description: board.description,
              isRoot: board.id === 'root',
            })}
          aria-label="Edit title and description"
          title="Edit details"
          class="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <Pencil class="h-4 w-4" />
        </button>
      </div>
      {#if board.description}
        <p class="mt-0.5 whitespace-pre-wrap text-sm text-[var(--text-secondary)]">
          {board.description}
        </p>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-2">
      {#if board.id !== 'root'}
        <button
          type="button"
          onclick={() => openConvertForEntry({ id: board.id, type: board.type, title: board.title })}
          title={isCollection ? 'Convert collection to board' : 'Convert board to collection'}
          aria-label={isCollection ? 'Convert collection to board' : 'Convert board to collection'}
          class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]"
        >
          {#if isCollection}
            <Columns3 class="h-3.5 w-3.5" />
            <span class="hidden sm:inline">Convert to board</span>
          {:else}
            <LayoutGrid class="h-3.5 w-3.5" />
            <span class="hidden sm:inline">Convert to collection</span>
          {/if}
        </button>
      {/if}

      {#if !isCollection}
        <button
          type="button"
          onclick={() => (saveTemplateOpen = true)}
          title="Save this board's column structure as a template"
          aria-label="Save board as template"
          class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]"
        >
          <BookmarkPlus class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">Save as template</span>
        </button>
      {/if}
    </div>
  </div>

  {#if isCollection && collectionColumn}
    <!-- Collection grid view (no columns) -->
    <div
      class="kanban-scroll flex-1 overflow-y-auto px-5 pt-1 pb-6"
      role="list"
      aria-label={`${board.title} entries`}
      ondragover={(e) => {
        if (e.dataTransfer?.types.includes('application/x-matryo-entry')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          onColumnAreaDragOver(collectionColumn.id);
        }
      }}
      ondrop={(e) => {
        if (e.dataTransfer?.types.includes('application/x-matryo-entry')) {
          e.preventDefault();
          onColumnAreaDrop(collectionColumn.id, e);
        }
      }}
    >
      <div class="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each collectionColumn.entries as entry (entry.id)}
          <EntryCard
            {entry}
            isDragging={draggedEntryId === entry.id}
            isKeyboardDragging={kbDnd?.isActive('entry', entry.id) ?? false}
            highlighted={highlightedEntryId === entry.id}
            dropMode={entryDropTarget?.columnId === collectionColumn.id &&
            entryDropTarget.entryId === entry.id
              ? entryDropTarget.mode
              : null}
            canAcceptNest={draggedEntryId !== entry.id}
            onDragStart={onEntryDragStart}
            onDragEnd={clearDragState}
            onDragOver={onEntryDragOver}
            onDrop={onEntryDrop}
            onToggleKeyboardDrag={startEntryKeyboardDrag}
            onToggleFavorite={handleToggleFavoriteEntry}
            onEdit={(e) =>
              (editingEntry = {
                id: e.id,
                type: e.type,
                title: e.title,
                description: e.description,
                url: e.url,
                previewImage: e.previewImage,
                siteName: e.siteName,
                embedUrl: e.embedUrl,
              })}
            onDelete={promptDeleteEntry}
            onOpenBoard={(boardId) => goto(`/boards/${boardId}`)}
          />
        {/each}

        <div class="py-1">
          <div class="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-column)]/40 p-1">
            <CreateEntryForm
              {templates}
              onCreate={(payload) => handleCreateEntry(collectionColumn.id, payload)}
            />
          </div>
        </div>
      </div>
    </div>
  {:else}
    <!-- Horizontal Kanban canvas -->
    <div class="kanban-scroll flex flex-1 items-start gap-4 overflow-x-auto px-5 pt-1 pb-6">
    {#each columns as column (column.id)}
      <Column
        {column}
        {templates}
        {draggedEntryId}
        keyboardDraggedEntryId={kbDnd?.active?.kind === 'entry' ? kbDnd.active.id : null}
        {entryDropTarget}
        {draggedColumnId}
        isKeyboardDragging={kbDnd?.isActive('column', column.id) ?? false}
        {columnDropTarget}
        highlighted={highlightedColumnId === column.id}
        {highlightedEntryId}
        {onColumnDragStart}
        onColumnDragEnd={clearDragState}
        {onColumnDragOver}
        {onColumnDrop}
        onToggleColumnKeyboardDrag={startColumnKeyboardDrag}
        {onEntryDragStart}
        onEntryDragEnd={clearDragState}
        {onEntryDragOver}
        {onEntryDrop}
        onToggleEntryKeyboardDrag={startEntryKeyboardDrag}
        {onColumnAreaDragOver}
        {onColumnAreaDrop}
        onRenameColumn={handleRenameColumn}
        onToggleFavoriteColumn={handleToggleFavoriteColumn}
        onDeleteColumn={promptDeleteColumn}
        onCreateEntry={handleCreateEntry}
        onToggleFavoriteEntry={handleToggleFavoriteEntry}
        onEditEntry={(entry) =>
          (editingEntry = {
            id: entry.id,
            type: entry.type,
            title: entry.title,
            description: entry.description,
            url: entry.url,
            previewImage: entry.previewImage,
            siteName: entry.siteName,
            embedUrl: entry.embedUrl,
          })}
        onDeleteEntry={promptDeleteEntry}
        onOpenBoard={(boardId) => goto(`/boards/${boardId}`)}
      />
    {/each}

    <!-- Add column widget -->
    <div class="w-[18.5rem] shrink-0">
      {#if !addingColumn}
        <button
          type="button"
          onclick={() => (addingColumn = true)}
          title="Add column"
          class="flex w-full cursor-pointer items-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-column)]/50 px-4 py-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]"
        >
          <Plus class="h-4 w-4" />
          Add column
        </button>
      {:else}
        <form
          onsubmit={handleAddColumn}
          class="space-y-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-column)] p-3"
        >
          <input
            bind:this={newColInput}
            bind:value={newColumnTitle}
            type="text"
            required
            maxlength="120"
            placeholder="Column title…"
            onkeydown={(e) => {
              if (e.key === 'Escape') {
                addingColumn = false;
                newColumnTitle = '';
              }
            }}
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
          <div class="flex items-center gap-1.5">
            <button
              type="submit"
              disabled={creatingCol || !newColumnTitle.trim()}
              class="flex-1 cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {creatingCol ? 'Adding…' : 'Add Column'}
            </button>
            <button
              type="button"
              onclick={() => {
                addingColumn = false;
                newColumnTitle = '';
              }}
              aria-label="Cancel"
              title="Cancel"
              class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
            >
              <X class="h-4 w-4" />
            </button>
          </div>
        </form>
      {/if}
    </div>
  </div>
  {/if}
</div>

<EntryModal
  open={editingEntry !== null}
  entry={editingEntry}
  currentBoardId={board.id}
  currentColumnId={editingEntryLocation.columnId}
  currentIndex={editingEntryLocation.index}
  localColumns={isCollection ? [] : localColumnOptions}
  {boardTree}
  onSave={handleSaveEntryModal}
  onDelete={(entry) => promptDeleteEntry(entry)}
  onClose={() => (editingEntry = null)}
/>

<SaveTemplateModal
  open={saveTemplateOpen}
  boardTitle={board.title}
  columnTitles={columns.map((c) => c.title)}
  onSave={handleSaveTemplate}
  onClose={() => (saveTemplateOpen = false)}
/>

<ConvertModal
  open={convertTarget !== null}
  sourceType={convertTarget?.type ?? 'board'}
  title={convertTarget?.title ?? ''}
  entryCount={convertTarget?.entryCount ?? 0}
  columnCount={convertTarget?.columnCount ?? 0}
  {templates}
  onConvert={handleConvert}
  onClose={() => (convertTarget = null)}
/>

<ConfirmDialog
  open={pendingConfirm !== null}
  title={pendingConfirm?.title ?? ''}
  message={pendingConfirm?.message ?? ''}
  confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirm'}
  destructive
  onConfirm={() => {
    const action = pendingConfirm?.action;
    pendingConfirm = null;
    if (action) void action();
  }}
  onCancel={() => (pendingConfirm = null)}
/>

{#if toast}
  <Toast message={toast.message} tone={toast.tone} onClose={() => (toast = null)} />
{/if}
