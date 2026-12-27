<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import {
    ChevronDown,
    ChevronRight,
    Columns3,
    GripVertical,
    Home,
    Layers,
    LayoutGrid,
    Users,
  } from '@lucide/svelte';
  import { personName } from '#lib/people.js';
  import type { BoardTreeColumn, BoardTreeNode } from '#lib/types.js';
  import {
    getActiveDrag,
    isSelfOrDescendantBoard,
    setActiveDrag,
    type SidebarDropTarget,
  } from '#lib/dnd.js';
  import { touchDrag } from '#lib/touch-drag.js';
  import Self from './SidebarTree.svelte';

  let {
    nodes,
    label,
    rootTree = nodes,
    activeBoardId,
    ancestorIds,
    depth = 0,
    forceExpand = false,
    dropTarget = null,
    keyboardDragId = null,
    keyboardDragKind = null,
    onSetDropTarget,
    onDrop,
    onToggleKeyboardDragBoard,
    onToggleKeyboardDragColumn,
    onNavigate,
  }: {
    nodes: BoardTreeNode[];
    /** Name of the whole tree for screen readers. */
    label?: string;
    rootTree?: BoardTreeNode[];
    activeBoardId: string | null;
    ancestorIds: Set<string>;
    depth?: number;
    forceExpand?: boolean;
    dropTarget?: SidebarDropTarget | null;
    keyboardDragId?: string | null;
    keyboardDragKind?: 'entry' | 'column' | null;
    onSetDropTarget?: (target: SidebarDropTarget | null) => void;
    onDrop?: (target: SidebarDropTarget, e: DragEvent) => void;
    onToggleKeyboardDragBoard?: (node: BoardTreeNode) => void;
    onToggleKeyboardDragColumn?: (col: BoardTreeColumn) => void;
    onNavigate?: () => void;
  } = $props();

  /** Deep levels move in less, so their names keep enough space. */
  function indent(level: number): string {
    const wide = Math.min(level, 4);
    const narrow = Math.min(level - wide, 6);
    return `${wide * 12 + narrow * 4 + 6}px`;
  }

  let expandedBoards = $state<Record<string, boolean>>({});
  let expandedColumns = $state<Record<string, boolean>>({});

  function isBoardExpanded(node: BoardTreeNode): boolean {
    if (forceExpand) return true;
    if (node.id in expandedBoards) return expandedBoards[node.id];
    return node.id === 'root' || node.id === activeBoardId || ancestorIds.has(node.id);
  }

  function hasNestedItems(node: BoardTreeNode): boolean {
    return node.columns.length > 0 || node.children.length > 0;
  }

  function toggleBoard(id: string, current: boolean) {
    expandedBoards = { ...expandedBoards, [id]: !current };
  }

  function columnHasActiveDescendant(col: BoardTreeColumn): boolean {
    for (const b of col.boards) {
      if (b.id === activeBoardId || ancestorIds.has(b.id)) return true;
      if (b.columns.some(columnHasActiveDescendant)) return true;
    }
    return false;
  }

  function isColumnExpanded(col: BoardTreeColumn): boolean {
    if (forceExpand) return true;
    if (col.id in expandedColumns) return expandedColumns[col.id];
    return columnHasActiveDescendant(col) || col.boards.length > 0;
  }

  function toggleColumn(id: string, current: boolean) {
    expandedColumns = { ...expandedColumns, [id]: !current };
  }

  function boardHref(boardId: string): string {
    return boardId === 'root' ? '/' : `/boards/${encodeURIComponent(boardId)}`;
  }

  // --- Drag & Drop ---
  function onBoardDragStart(node: BoardTreeNode, e: DragEvent) {
    if (!node.canManage) {
      e.preventDefault();
      return;
    }
    setActiveDrag({ kind: 'entry', id: node.id });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-matryo-entry', node.id);
      e.dataTransfer.setData('text/plain', node.title);
    }
  }

  function onColumnDragStart(col: BoardTreeColumn, e: DragEvent) {
    setActiveDrag({ kind: 'column', id: col.id, boardId: col.boardId });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-matryo-column', col.id);
      e.dataTransfer.setData('text/plain', col.title);
    }
  }

  function onDragEnd() {
    setActiveDrag(null);
    onSetDropTarget?.(null);
  }

  function computeBoardTarget(node: BoardTreeNode, e: DragEvent): SidebarDropTarget | null {
    if (!e.dataTransfer?.types.includes('application/x-matryo-entry')) return null;
    const active = getActiveDrag();
    if (active?.kind === 'entry' && isSelfOrDescendantBoard(rootTree, active.id, node.id)) {
      return null;
    }

    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;

    if (node.access === 'viewer') return null;
    if (!node.canManage || !node.parentColumnId || (ratio >= 0.25 && ratio <= 0.75)) {
      return {
        kind: 'board',
        id: node.id,
        mode: 'nest',
        columnId: node.parentColumnId,
        position: node.position,
      };
    }

    const mode = ratio < 0.25 ? 'before' : 'after';
    return {
      kind: 'board',
      id: node.id,
      mode,
      columnId: node.parentColumnId,
      position: mode === 'before' ? node.position : node.position + 1,
    };
  }

  function computeColumnTarget(
    node: BoardTreeNode,
    col: BoardTreeColumn,
    e: DragEvent,
  ): SidebarDropTarget | null {
    if (node.access === 'viewer') return null;
    const isColDrag = e.dataTransfer?.types.includes('application/x-matryo-column');
    const isEntryDrag = e.dataTransfer?.types.includes('application/x-matryo-entry');
    const active = getActiveDrag();

    if (isColDrag) {
      if (active?.kind === 'column' && (active.boardId !== col.boardId || active.id === col.id)) {
        return null;
      }
      const el = e.currentTarget as HTMLElement;
      const rect = el.getBoundingClientRect();
      const mode = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      return {
        kind: 'column',
        id: col.id,
        boardId: col.boardId,
        mode,
        position: mode === 'before' ? col.position : col.position + 1,
      };
    }

    if (isEntryDrag) {
      if (active?.kind === 'entry' && isSelfOrDescendantBoard(rootTree, active.id, col.boardId)) {
        return null;
      }
      return {
        kind: 'column',
        id: col.id,
        boardId: col.boardId,
        mode: 'into',
        position: col.position,
      };
    }

    return null;
  }

  function handleBoardDragOver(node: BoardTreeNode, e: DragEvent) {
    const target = computeBoardTarget(node, e);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    onSetDropTarget?.(target);
  }

  function handleBoardDrop(node: BoardTreeNode, e: DragEvent) {
    const target = computeBoardTarget(node, e);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    onDrop?.(target, e);
  }

  function handleColumnDragOver(node: BoardTreeNode, col: BoardTreeColumn, e: DragEvent) {
    const target = computeColumnTarget(node, col, e);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    onSetDropTarget?.(target);
  }

  function handleColumnDrop(node: BoardTreeNode, col: BoardTreeColumn, e: DragEvent) {
    const target = computeColumnTarget(node, col, e);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    onDrop?.(target, e);
  }
</script>

<ul class="space-y-0.5" role={depth === 0 ? 'tree' : 'group'} aria-label={label}>
  {#each nodes as node (node.id)}
    <li
      role="treeitem"
      aria-selected={node.id === activeBoardId}
      aria-expanded={hasNestedItems(node) ? isBoardExpanded(node) : undefined}
    >
      <div class="relative">
        {#if dropTarget?.kind === 'board' && dropTarget.id === node.id && dropTarget.mode === 'before'}
          <div
            class="pointer-events-none absolute -top-0.5 right-1 left-2 z-10 h-0.5 rounded-full bg-[var(--accent)]"
          ></div>
        {/if}

        <div
          role="group"
          aria-label={m.board_with_title({ title: node.title })}
          data-sidebar-board-id={node.id}
          draggable={!forceExpand && node.canManage}
          ondragstart={(e) => onBoardDragStart(node, e)}
          ondragend={onDragEnd}
          ondragover={(e) => handleBoardDragOver(node, e)}
          ondrop={(e) => handleBoardDrop(node, e)}
          class="group flex items-center gap-1 rounded-lg px-1.5 py-1.5 text-sm transition-colors {keyboardDragKind ===
            'entry' && keyboardDragId === node.id
            ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
            : dropTarget?.kind === 'board' &&
                dropTarget.id === node.id &&
                dropTarget.mode === 'nest'
              ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]/60'
              : node.id === activeBoardId
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
          style:padding-left={indent(depth)}
        >
          {#if hasNestedItems(node)}
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                toggleBoard(node.id, isBoardExpanded(node));
              }}
              aria-label={isBoardExpanded(node)
                ? m.collapse_title({ title: node.title })
                : m.expand_title({ title: node.title })}
              title={isBoardExpanded(node) ? m.collapse() : m.expand()}
              class="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
            >
              {#if isBoardExpanded(node)}
                <ChevronDown class="h-3.5 w-3.5" />
              {:else}
                <ChevronRight class="h-3.5 w-3.5" />
              {/if}
            </button>
          {:else}
            <span class="inline-block h-5 w-5 shrink-0" aria-hidden="true"></span>
          {/if}

          <a
            href={boardHref(node.id)}
            onclick={() => onNavigate?.()}
            class="flex min-w-0 flex-1 items-center gap-2 py-0.5"
          >
            {#if node.id === 'root'}
              <span class="inline-flex shrink-0" title={m.home()}>
                <Home class="h-3.5 w-3.5 opacity-80" />
              </span>
            {:else if node.type === 'collection'}
              <span class="inline-flex shrink-0" title={m.collection()}>
                <LayoutGrid class="h-3.5 w-3.5 opacity-80" />
              </span>
            {:else}
              <span class="inline-flex shrink-0" title={m.board()}>
                <Columns3 class="h-3.5 w-3.5 opacity-80" />
              </span>
            {/if}
            <span class="truncate" title={node.title}>{node.title}</span>
            {#if depth === 0 && node.owner}
              <span
                class="ml-auto max-w-24 shrink-0 truncate text-xs font-normal text-[var(--text-muted)]"
                title={m.shared_by_person({ person: personName(node.owner) })}
              >
                {personName(node.owner)}
              </span>
            {:else if node.isShared}
              <span class="ml-auto inline-flex shrink-0" title={m.shared()}>
                <Users class="h-3 w-3 opacity-70" />
              </span>
            {/if}
          </a>

          {#if !forceExpand && node.canManage && onToggleKeyboardDragBoard}
            <button
              type="button"
              data-drag-handle={`sidebar-board:${node.id}`}
              {@attach touchDrag}
              onclick={(e) => e.stopPropagation()}
              onkeydown={(e) => {
                if (
                  (e.key === 'Enter' || e.key === ' ') &&
                  !(keyboardDragKind === 'entry' && keyboardDragId === node.id)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleKeyboardDragBoard(node);
                }
              }}
              aria-label={m.drag_type_title({ type: node.type, title: node.title })}
              aria-pressed={keyboardDragKind === 'entry' && keyboardDragId === node.id}
              title={m.drag_to_move_or_press_enter_space()}
              class="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md transition-colors active:cursor-grabbing [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {keyboardDragKind ===
                'entry' && keyboardDragId === node.id
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
                : 'text-[var(--text-muted)]/75 hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'}"
            >
              <GripVertical class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          {/if}
        </div>

        {#if dropTarget?.kind === 'board' && dropTarget.id === node.id && dropTarget.mode === 'after'}
          <div
            class="pointer-events-none absolute right-1 -bottom-0.5 left-2 z-10 h-0.5 rounded-full bg-[var(--accent)]"
          ></div>
        {/if}
      </div>

      {#if node.children.length > 0 && isBoardExpanded(node)}
        <Self
          nodes={node.children}
          {rootTree}
          {activeBoardId}
          {ancestorIds}
          depth={depth + 1}
          {forceExpand}
          {dropTarget}
          {keyboardDragId}
          {keyboardDragKind}
          {onSetDropTarget}
          {onDrop}
          {onToggleKeyboardDragBoard}
          {onToggleKeyboardDragColumn}
          {onNavigate}
        />
      {:else if node.columns.length > 0 && isBoardExpanded(node)}
        <ul class="mt-0.5 space-y-0.5" role="group">
          {#each node.columns as col (col.id)}
            <li
              role="treeitem"
              aria-selected="false"
              aria-expanded={col.boards.length > 0 ? isColumnExpanded(col) : undefined}
            >
              <div class="relative">
                {#if dropTarget?.kind === 'column' && dropTarget.id === col.id && dropTarget.mode === 'before'}
                  <div
                    class="pointer-events-none absolute -top-0.5 right-1 left-4 z-10 h-0.5 rounded-full bg-[var(--accent)]"
                  ></div>
                {/if}

                <div
                  role="group"
                  aria-label={m.column_with_title_heading({ title: col.title })}
                  data-sidebar-column-id={col.id}
                  draggable={!forceExpand && node.access !== 'viewer'}
                  ondragstart={(e) => onColumnDragStart(col, e)}
                  ondragend={onDragEnd}
                  ondragover={(e) => handleColumnDragOver(node, col, e)}
                  ondrop={(e) => handleColumnDrop(node, col, e)}
                  class="group flex items-center gap-1 rounded-lg px-1.5 py-1 text-sm transition-colors {keyboardDragKind ===
                    'column' && keyboardDragId === col.id
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
                    : dropTarget?.kind === 'column' &&
                        dropTarget.id === col.id &&
                        dropTarget.mode === 'into'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]/60'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
                  style:padding-left={indent(depth + 1)}
                >
                  {#if col.boards.length > 0}
                    <button
                      type="button"
                      onclick={(e) => {
                        e.stopPropagation();
                        toggleColumn(col.id, isColumnExpanded(col));
                      }}
                      aria-label={isColumnExpanded(col)
                        ? m.collapse_column_title({ title: col.title })
                        : m.expand_column_title({ title: col.title })}
                      title={isColumnExpanded(col) ? m.collapse_column() : m.expand_column()}
                      class="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                    >
                      {#if isColumnExpanded(col)}
                        <ChevronDown class="h-3 w-3" />
                      {:else}
                        <ChevronRight class="h-3 w-3" />
                      {/if}
                    </button>
                  {:else}
                    <span class="inline-block h-4 w-4 shrink-0" aria-hidden="true"></span>
                  {/if}

                  <a
                    href={`${boardHref(node.id)}#col-${col.id}`}
                    onclick={() => onNavigate?.()}
                    class="flex min-w-0 flex-1 items-center gap-1.5 py-0.5"
                  >
                    <span class="inline-flex shrink-0" title={m.column()}>
                      <Layers class="h-3 w-3 opacity-70" />
                    </span>
                    <span class="truncate font-medium" title={col.title}>{col.title}</span>
                  </a>

                  {#if !forceExpand && node.access !== 'viewer' && onToggleKeyboardDragColumn}
                    <button
                      type="button"
                      data-drag-handle={`sidebar-column:${col.id}`}
                      {@attach touchDrag}
                      onclick={(e) => e.stopPropagation()}
                      onkeydown={(e) => {
                        if (
                          (e.key === 'Enter' || e.key === ' ') &&
                          !(keyboardDragKind === 'column' && keyboardDragId === col.id)
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          onToggleKeyboardDragColumn(col);
                        }
                      }}
                      aria-label={m.drag_column_title({ title: col.title })}
                      aria-pressed={keyboardDragKind === 'column' && keyboardDragId === col.id}
                      title={m.drag_to_reorder_column_or_press_enter()}
                      class="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md transition-colors active:cursor-grabbing [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {keyboardDragKind ===
                        'column' && keyboardDragId === col.id
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
                        : 'text-[var(--text-muted)]/75 hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'}"
                    >
                      <GripVertical class="h-3 w-3" aria-hidden="true" />
                    </button>
                  {/if}
                </div>

                {#if dropTarget?.kind === 'column' && dropTarget.id === col.id && dropTarget.mode === 'after'}
                  <div
                    class="pointer-events-none absolute right-1 -bottom-0.5 left-4 z-10 h-0.5 rounded-full bg-[var(--accent)]"
                  ></div>
                {/if}
              </div>

              {#if col.boards.length > 0 && isColumnExpanded(col)}
                <Self
                  nodes={col.boards}
                  {rootTree}
                  {activeBoardId}
                  {ancestorIds}
                  depth={depth + 2}
                  {forceExpand}
                  {dropTarget}
                  {keyboardDragId}
                  {keyboardDragKind}
                  {onSetDropTarget}
                  {onDrop}
                  {onToggleKeyboardDragBoard}
                  {onToggleKeyboardDragColumn}
                  {onNavigate}
                />
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </li>
  {/each}
</ul>
