<script lang="ts">
  import { goto, invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { setContext, tick, type Snippet } from 'svelte';
  import {
    Columns3,
    FileText,
    Home,
    Layers,
    LayoutGrid,
    LayoutTemplate,
    Link2,
    LogOut,
    PanelLeft,
    PanelLeftClose,
    Search,
    Settings,
    Star,
    X,
  } from '@lucide/svelte';
  import type {
    AppSettings,
    BoardTemplate,
    BoardTreeColumn,
    BoardTreeNode,
    BreadcrumbItem,
    CardLayoutPreference,
    FavoriteItem,
    FontSizePreference,
    SearchResult,
  } from '#lib/types.js';
  import { apiRequest } from '#lib/api.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';
  import { applyFontSize } from '#lib/font-size.js';
  import { applyCardLayout } from '#lib/card-layout.js';
  import {
    buildSidebarDropStops,
    KEYBOARD_DND_CONTEXT,
    locateBoardInTree,
    locateColumnInTree,
    sameSidebarTarget,
    setActiveDrag,
    type KeyboardDragBridge,
    type KeyboardDragController,
    type KeyboardDragItem,
    type KeyboardDragZone,
    type SidebarDropStop,
    type SidebarDropTarget,
  } from '#lib/dnd.js';
  import { filterBoardTree } from '#lib/sidebar-filter.js';
  import MatryoLogo from '#lib/components/MatryoLogo.svelte';
  import SidebarTree from '#lib/components/SidebarTree.svelte';
  import Breadcrumbs from '#lib/components/Breadcrumbs.svelte';
  import ThemeToggle from '#lib/components/ThemeToggle.svelte';
  import TemplatesModal from '#lib/components/TemplatesModal.svelte';
  import SettingsModal from '#lib/components/SettingsModal.svelte';
  import Toast from '#lib/components/Toast.svelte';

  let { data, children }: { data: AppLayoutData; children: Snippet } = $props();

  type AppLayoutData = {
    user: { id: number; username: string };
    boardTree: BoardTreeNode[];
    favorites: FavoriteItem[];
    templates: BoardTemplate[];
    settings: AppSettings;
    apiTokenStatus: { hasToken: boolean; createdAt: string | null };
  };

  let sidebarOpen = $state(true);
  let mobileMenuOpen = $state(false);
  let mobileDrawerEl = $state<HTMLDialogElement | null>(null);
  let templatesOpen = $state(false);

  $effect(() => {
    const el = mobileDrawerEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => {
      if (el.open) el.close();
    });
  });

  $effect(() => {
    const el = mobileDrawerEl;
    if (!el) return;
    if (mobileMenuOpen && !el.open) {
      el.showModal();
    } else if (!mobileMenuOpen && el.open) {
      el.close();
    }
  });

  $effect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches && mobileMenuOpen) {
        mobileMenuOpen = false;
        mobileDrawerEl?.close();
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  });
  let settingsOpen = $state(false);
  let searchQuery = $state('');
  let sidebarDropTarget = $state<SidebarDropTarget | null>(null);
  let desktopSidebarEl = $state<HTMLElement | null>(null);
  let kbDrag = $state<KeyboardDragItem | null>(null);
  let kbZone = $state<KeyboardDragZone | null>(null);
  let kbSidebarStops = $state<SidebarDropStop[]>([]);
  let kbSidebarStopIdx = $state(0);
  let kbAnnouncement = $state('');
  let boardBridge: KeyboardDragBridge | null = null;
  let toast = $state<{ message: string; tone: 'error' | 'success' | 'info' } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    applyFontSize(data.settings.fontSize, true);
    applyCardLayout(data.settings.cardLayout, true);
  });

  let isFiltering = $derived(searchQuery.trim().length > 0);
  let filteredBoardTree = $derived(filterBoardTree(data.boardTree, searchQuery));
  let searchResults = $state<SearchResult[]>([]);
  let searching = $state(false);
  let filteredFavorites = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.favorites;
    return data.favorites.filter(
      (f) => f.title.toLowerCase().includes(q) || f.location.toLowerCase().includes(q),
    );
  });

  $effect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      searchResults = [];
      searching = false;
      return;
    }
    const controller = new AbortController();
    searching = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (!res.ok) return;
        const payload = (await res.json()) as { results?: SearchResult[] };
        if (!controller.signal.aborted) {
          searchResults = payload.results ?? [];
        }
      } catch {
        // Ignore aborted or failed search requests
      } finally {
        if (!controller.signal.aborted) {
          searching = false;
        }
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  function searchResultHref(item: SearchResult): string {
    if (item.type === 'board' || item.type === 'collection') {
      return item.id === 'root' ? '/' : `/boards/${item.id}`;
    }
    const base = item.boardId === 'root' ? '/' : `/boards/${item.boardId}`;
    return `${base}#entry-${item.id}`;
  }

  function favoriteHref(fav: FavoriteItem): string {
    const base = fav.boardId === 'root' ? '/' : `/boards/${fav.boardId}`;
    if (fav.kind === 'board' || fav.kind === 'collection') {
      return fav.id === 'root' ? '/' : `/boards/${fav.id}`;
    }
    if (fav.kind === 'column') {
      return `${base}#col-${fav.id}`;
    }
    return `${base}#entry-${fav.id}`;
  }

  async function handleUnfavorite(fav: FavoriteItem) {
    try {
      const endpoint =
        fav.kind === 'column' ? `/api/columns/${fav.id}` : `/api/entries/${fav.id}`;
      await apiRequest(endpoint, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: false }),
      });
      await invalidateAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove favorite');
    }
  }

  function showToast(message: string, tone: 'error' | 'success' | 'info' = 'error') {
    toast = { message, tone };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast = null;
    }, 3200);
  }

  let breadcrumbs = $derived<BreadcrumbItem[]>(
    (page.data?.boardDetail?.breadcrumbs as BreadcrumbItem[] | undefined) ?? [
      { id: 'root', title: 'Home', kind: 'board' },
    ],
  );
  let activeBoardId = $derived<string>(
    (page.data?.boardDetail?.board?.id as string | undefined) ?? 'root',
  );
  let ancestorIds = $derived(
    new Set(
      breadcrumbs
        .slice(0, -1)
        .filter((b) => b.kind === 'board' || b.kind === 'collection')
        .map((b) => b.id),
    ),
  );

  function findBoardInTree(nodes: BoardTreeNode[], id: string): BoardTreeNode | null {
    for (const n of nodes) {
      if (n.id === id) return n;
      for (const col of n.columns) {
        const hit = findBoardInTree(col.boards, id);
        if (hit) return hit;
      }
      const childHit = findBoardInTree(n.children, id);
      if (childHit) return childHit;
    }
    return null;
  }

  function findColumnPosition(nodes: BoardTreeNode[], colId: string): number | null {
    for (const n of nodes) {
      for (const col of n.columns) {
        if (col.id === colId) return col.position;
        const hit = findColumnPosition(col.boards, colId);
        if (hit !== null) return hit;
      }
      const childHit = findColumnPosition(n.children, colId);
      if (childHit !== null) return childHit;
    }
    return null;
  }

  function announceKb(message: string) {
    // Clearing briefly ensures screen readers re-announce identical consecutive strings
    kbAnnouncement = '';
    queueMicrotask(() => {
      kbAnnouncement = message;
    });
  }

  function collectVisibleSidebarStops(item: KeyboardDragItem): SidebarDropStop[] {
    const visibleBoardIds = new Set<string>();
    const visibleColumnIds = new Set<string>();
    const root = desktopSidebarEl;
    if (root) {
      root.querySelectorAll<HTMLElement>('[data-sidebar-board-id]').forEach((el) => {
        if (el.dataset.sidebarBoardId) visibleBoardIds.add(el.dataset.sidebarBoardId);
      });
      root.querySelectorAll<HTMLElement>('[data-sidebar-column-id]').forEach((el) => {
        if (el.dataset.sidebarColumnId) visibleColumnIds.add(el.dataset.sidebarColumnId);
      });
    }
    return buildSidebarDropStops(
      filteredBoardTree.length > 0 ? filteredBoardTree : data.boardTree,
      item,
      visibleBoardIds.size > 0 ? visibleBoardIds : undefined,
      visibleColumnIds.size > 0 ? visibleColumnIds : undefined,
    );
  }

  function scrollSidebarTargetIntoView(target: SidebarDropTarget | null) {
    if (!target || !desktopSidebarEl) return;
    const selector =
      target.kind === 'board'
        ? `[data-sidebar-board-id="${target.id}"]`
        : `[data-sidebar-column-id="${target.id}"]`;
    desktopSidebarEl.querySelector<HTMLElement>(selector)?.scrollIntoView({ block: 'nearest' });
  }

  function focusSidebarHandle(kind: 'entry' | 'column', id: string) {
    const selector =
      kind === 'column'
        ? `[data-drag-handle="sidebar-column:${id}"]`
        : `[data-drag-handle="sidebar-board:${id}"]`;
    desktopSidebarEl?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: false });
  }

  async function enterSidebarZone(item: KeyboardDragItem) {
    if (!sidebarOpen) {
      sidebarOpen = true;
    }
    await tick();
    const stops = collectVisibleSidebarStops(item);
    kbSidebarStops = stops;
    kbZone = 'sidebar';
    if (stops.length === 0) {
      sidebarDropTarget = null;
      announceKb(`No valid drop targets in sidebar for ${item.title}. Press Escape to cancel.`);
      return;
    }
    // Start near the active board or the item's own sibling position if visible
    let initialIdx = stops.findIndex(
      (s) => s.target.kind === 'board' && s.target.id === item.originBoardId && s.target.mode === 'nest',
    );
    if (initialIdx === -1) initialIdx = 0;
    kbSidebarStopIdx = initialIdx;
    sidebarDropTarget = stops[initialIdx].target;
    scrollSidebarTargetIntoView(sidebarDropTarget);
    announceKb(`In sidebar. ${stops[initialIdx].label}. Use Up/Down arrows, Right to return to board, Enter/Space to drop, Escape to cancel.`);
  }

  async function restoreOriginFocus(item: KeyboardDragItem) {
    await tick();
    if (item.origin === 'sidebar') {
      focusSidebarHandle(item.kind, item.id);
    } else {
      boardBridge?.focusBoardHandle(item.kind, item.id);
    }
  }

  function startSidebarBoardKeyboardDrag(node: BoardTreeNode) {
    if (node.id === 'root') return;
    const located = locateBoardInTree(data.boardTree, node.id);
    if (!located) return;
    const item: KeyboardDragItem = {
      kind: 'entry',
      id: node.id,
      title: node.title,
      entryType: node.type,
      origin: 'sidebar',
      originBoardId: located.parentBoard?.id ?? 'root',
      originColumnId: located.parentColumn?.id ?? null,
      originIndex: located.index,
    };
    kbDndController.start(item);
  }

  function startSidebarColumnKeyboardDrag(col: BoardTreeColumn) {
    const located = locateColumnInTree(data.boardTree, col.id);
    if (!located) return;
    const item: KeyboardDragItem = {
      kind: 'column',
      id: col.id,
      title: col.title,
      origin: 'sidebar',
      originBoardId: col.boardId,
      originColumnId: null,
      originIndex: located.index,
    };
    kbDndController.start(item);
  }

  async function commitSidebarDropTarget(
    kind: 'entry' | 'column',
    itemId: string,
    target: SidebarDropTarget,
    showSuccessToast = true,
  ) {
    if (target.kind === 'column' && (target.mode === 'before' || target.mode === 'after')) {
      if (kind !== 'column' || itemId === target.id) return;
      const currentPos = findColumnPosition(data.boardTree, itemId);
      let nextPos = target.position;
      if (currentPos !== null && currentPos < nextPos) {
        nextPos -= 1;
      }
      if (currentPos !== null && currentPos === nextPos) return;
      await apiRequest(`/api/columns/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ position: Math.max(0, nextPos) }),
      });
      await invalidateAll();
      return;
    }

    if (kind !== 'entry') return;

    if (target.kind === 'board' && target.mode === 'nest') {
      if (itemId === target.id) return;
      await apiRequest(`/api/entries/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ targetBoardId: target.id }),
      });
      if (showSuccessToast) showToast('Moved entry into board', 'success');
      await invalidateAll();
      return;
    }

    if (target.kind === 'board' && target.columnId) {
      const dragged = findBoardInTree(data.boardTree, itemId);
      let nextPos = target.position;
      if (dragged && dragged.parentColumnId === target.columnId && dragged.position < nextPos) {
        nextPos -= 1;
      }
      if (dragged && dragged.parentColumnId === target.columnId && dragged.position === nextPos) {
        return;
      }
      await apiRequest(`/api/entries/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ columnId: target.columnId, position: Math.max(0, nextPos) }),
      });
      await invalidateAll();
      return;
    }

    if (target.kind === 'column' && target.mode === 'into') {
      await apiRequest(`/api/entries/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify({ columnId: target.id }),
      });
      if (showSuccessToast) showToast('Moved entry into column', 'success');
      await invalidateAll();
    }
  }

  const kbDndController: KeyboardDragController = {
    get active() {
      return kbDrag;
    },
    get zone() {
      return kbZone;
    },
    get sidebarDropTarget() {
      return sidebarDropTarget;
    },
    isActive(kind, id) {
      return kbDrag?.kind === kind && kbDrag.id === id;
    },
    start(item) {
      if (kbDrag) {
        void kbDndController.cancel();
      }
      kbDrag = item;
      kbZone = item.origin;
      if (item.origin === 'sidebar') {
        const stops = collectVisibleSidebarStops(item);
        kbSidebarStops = stops;
        let initialIdx = stops.findIndex(
          (s) =>
            (item.kind === 'column' && s.target.kind === 'column' && s.target.boardId === item.originBoardId) ||
            (item.kind === 'entry' &&
              s.target.kind === 'board' &&
              s.target.id === item.originBoardId &&
              s.target.mode === 'nest'),
        );
        if (initialIdx === -1) initialIdx = 0;
        kbSidebarStopIdx = initialIdx;
        sidebarDropTarget = stops[initialIdx]?.target ?? null;
        scrollSidebarTargetIntoView(sidebarDropTarget);
        const hint =
          item.kind === 'entry'
            ? 'Arrow keys to move, Right to move onto open board, Enter or Space to drop, Escape to cancel.'
            : 'Up/Down arrows to move, Enter or Space to drop, Escape to cancel.';
        announceKb(`Picked up ${item.title}. ${stops[initialIdx]?.label ?? ''} ${hint}`);
      } else {
        kbSidebarStops = [];
        sidebarDropTarget = null;
        const hint =
          item.kind === 'entry'
            ? 'Arrow keys to move (Left from first column enters sidebar), Enter or Space to drop, Escape to cancel.'
            : 'Left/Right arrows to reorder, Enter or Space to drop, Escape to cancel.';
        announceKb(`Picked up ${item.title}. ${hint}`);
      }
    },
    registerBoardBridge(bridge) {
      boardBridge = bridge;
      return () => {
        if (boardBridge === bridge) boardBridge = null;
      };
    },
    enterSidebarFromBoard(item) {
      void enterSidebarZone(item);
    },
    async cancel(options) {
      const current = kbDrag;
      if (!current) return;
      const restoreFocus = options?.restoreFocus ?? true;
      boardBridge?.cancelBoardDrag();
      kbDrag = null;
      kbZone = null;
      kbSidebarStops = [];
      sidebarDropTarget = null;
      announceKb(`Cancelled moving ${current.title}.`);
      if (restoreFocus) {
        await restoreOriginFocus(current);
      }
    },
    async commit() {
      const current = kbDrag;
      const zone = kbZone;
      const target = sidebarDropTarget;
      const stopLabel = kbSidebarStops[kbSidebarStopIdx]?.label ?? '';
      if (!current || !zone) return;

      kbDrag = null;
      kbZone = null;
      kbSidebarStops = [];
      sidebarDropTarget = null;

      if (zone === 'board') {
        await boardBridge?.commitBoardDrop();
        return;
      }

      if (!target) {
        announceKb(`No drop target selected for ${current.title}.`);
        await restoreOriginFocus(current);
        return;
      }

      try {
        await commitSidebarDropTarget(current.kind, current.id, target, true);
        announceKb(`Dropped ${current.title}: ${stopLabel}.`);
        await tick();
        focusSidebarHandle(current.kind, current.id);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Move failed');
        await restoreOriginFocus(current);
      }
    },
    announce: announceKb,
  };

  setContext(KEYBOARD_DND_CONTEXT, kbDndController);

  function expectedDragHandleId(item: KeyboardDragItem): string {
    if (item.origin === 'sidebar') {
      return item.kind === 'column' ? `sidebar-column:${item.id}` : `sidebar-board:${item.id}`;
    }
    return `${item.kind}:${item.id}`;
  }

  function handleWindowFocusIn(e: FocusEvent) {
    if (!kbDrag) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const handleAttr = target.closest<HTMLElement>('[data-drag-handle]')?.dataset.dragHandle;
    if (handleAttr !== expectedDragHandleId(kbDrag)) {
      void kbDndController.cancel({ restoreFocus: false });
    }
  }

  function handleWindowPointerDown(e: PointerEvent) {
    if (!kbDrag) return;
    const target = e.target as HTMLElement | null;
    const handleAttr = target?.closest<HTMLElement>('[data-drag-handle]')?.dataset.dragHandle;
    if (handleAttr !== expectedDragHandleId(kbDrag)) {
      void kbDndController.cancel({ restoreFocus: false });
    }
  }

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (!kbDrag) return;
    if (e.key === 'Tab') {
      void kbDndController.cancel({ restoreFocus: false });
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      void kbDndController.cancel();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      void kbDndController.commit();
      return;
    }
    if (
      e.key !== 'ArrowUp' &&
      e.key !== 'ArrowDown' &&
      e.key !== 'ArrowLeft' &&
      e.key !== 'ArrowRight'
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    if (kbZone === 'board') {
      boardBridge?.handleBoardArrow(e.key);
      return;
    }

    // Sidebar zone
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (kbSidebarStops.length === 0) return;
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx = Math.max(0, Math.min(kbSidebarStops.length - 1, kbSidebarStopIdx + delta));
      if (nextIdx === kbSidebarStopIdx && sameSidebarTarget(sidebarDropTarget, kbSidebarStops[nextIdx].target)) {
        return;
      }
      kbSidebarStopIdx = nextIdx;
      sidebarDropTarget = kbSidebarStops[nextIdx].target;
      scrollSidebarTargetIntoView(sidebarDropTarget);
      announceKb(kbSidebarStops[nextIdx].label);
      return;
    }

    if (e.key === 'ArrowRight' && kbDrag.kind === 'entry' && boardBridge) {
      const entered = boardBridge.enterFromSidebar(kbDrag);
      if (entered) {
        kbZone = 'board';
        sidebarDropTarget = null;
      }
    }
  }

  async function handleSidebarDrop(target: SidebarDropTarget, e: DragEvent) {
    sidebarDropTarget = null;
    setActiveDrag(null);

    try {
      if (target.kind === 'column' && (target.mode === 'before' || target.mode === 'after')) {
        const colId = e.dataTransfer?.getData('application/x-matryo-column');
        if (!colId || colId === target.id) return;
        await commitSidebarDropTarget('column', colId, target);
        return;
      }

      const entryId = e.dataTransfer?.getData('application/x-matryo-entry');
      if (!entryId) return;
      await commitSidebarDropTarget('entry', entryId, target);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Move failed');
    }
  }

  async function handleDeleteTemplate(template: BoardTemplate) {
    try {
      await apiRequest(`/api/templates/${template.id}`, { method: 'DELETE' });
      showToast(`Deleted template “${template.name}”`, 'success');
      await invalidateAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete template');
    }
  }

  async function handleSaveSettings(payload: {
    fontSize?: FontSizePreference;
    cardLayout?: CardLayoutPreference;
  }) {
    await apiRequest<AppSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    showToast('Settings saved', 'success');
    await invalidateAll();
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      await goto('/login', { invalidateAll: true });
    }
  }
</script>

<svelte:window
  onkeydown={handleWindowKeyDown}
  onfocusin={handleWindowFocusIn}
  onpointerdown={handleWindowPointerDown}
/>

<div class="flex h-screen overflow-hidden bg-[var(--bg-app)]">
  <!-- Desktop Sidebar -->
  {#if sidebarOpen}
    <aside
      bind:this={desktopSidebarEl}
      aria-label="Boards navigation"
      class="hidden w-56 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] md:flex"
    >
      <div class="flex h-14 items-center gap-2.5 border-b border-[var(--border)] px-4">
        <MatryoLogo size={26} />
        <a href="/" class="text-base font-bold tracking-tight text-[var(--text-primary)]">
          Matryo
        </a>
      </div>
      <div class="border-b border-[var(--border)] px-3 py-2.5">
        <div class="relative">
          <Search
            class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            bind:value={searchQuery}
            placeholder="Search boards, cards & links…"
            aria-label="Search boards, cards, and links"
            title="Filter boards and columns"
            onkeydown={(e) => {
              if (e.key === 'Escape') searchQuery = '';
            }}
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-1.5 pr-7 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] [&::-webkit-search-cancel-button]:hidden"
          />
          {#if isFiltering}
            <button
              type="button"
              onclick={() => (searchQuery = '')}
              aria-label="Clear filter"
            title="Clear filter"
              class="absolute top-1/2 right-1.5 inline-flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
            >
              <X class="h-3 w-3" />
            </button>
          {/if}
        </div>
      </div>
      <div class="kanban-scroll flex-1 overflow-y-auto p-3">
        {#if filteredFavorites.length > 0}
          <div class="mb-4">
            <p class="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              <span class="inline-flex shrink-0" title="Favorites">
                <Star class="h-3 w-3 fill-current text-[var(--star)]" aria-hidden="true" />
              </span>
              Favorites
            </p>
            <ul class="space-y-0.5">
              {#each filteredFavorites as fav (`${fav.kind}-${fav.id}`)}
                <li class="group flex items-center gap-1 rounded-lg px-2 py-1 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]">
                  <a
                    href={favoriteHref(fav)}
                    title={fav.location}
                    class="flex min-w-0 flex-1 items-center gap-2 py-0.5"
                  >
                    {#if fav.id === 'root'}
                      <span class="inline-flex shrink-0" title="Home board">
                        <Home class="h-3.5 w-3.5 opacity-80" />
                      </span>
                    {:else if fav.kind === 'board'}
                      <span class="inline-flex shrink-0" title="Board">
                        <Columns3 class="h-3.5 w-3.5 text-[var(--accent)]" />
                      </span>
                    {:else if fav.kind === 'collection'}
                      <span class="inline-flex shrink-0" title="Collection">
                        <LayoutGrid class="h-3.5 w-3.5 text-[var(--accent)]" />
                      </span>
                    {:else if fav.kind === 'column'}
                      <span class="inline-flex shrink-0" title="Column">
                        <Layers class="h-3.5 w-3.5 opacity-75" />
                      </span>
                    {:else if fav.kind === 'link'}
                      <span class="inline-flex shrink-0" title="Link">
                        <Link2 class="h-3.5 w-3.5 text-[var(--accent)]" />
                      </span>
                    {:else}
                      <span class="inline-flex shrink-0" title="Card">
                        <FileText class="h-3.5 w-3.5 text-[var(--accent)]" />
                      </span>
                    {/if}
                    <span class="truncate text-sm font-medium">{fav.title}</span>
                  </a>
                  <button
                    type="button"
                    onclick={() => handleUnfavorite(fav)}
                    aria-label={`Remove ${fav.title} from favorites`}
                    title="Remove from favorites"
                    class="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--star)] opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 hover:bg-[var(--bg-surface)]"
                  >
                    <Star class="h-3 w-3 fill-current" />
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if isFiltering && searchQuery.trim().length >= 2}
          <div class="mb-4">
            <p class="mb-1.5 flex items-center justify-between px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
              <span>Matches</span>
              {#if searching}
                <span class="font-normal normal-case">Searching…</span>
              {:else}
                <span class="tabular-nums">{searchResults.length}</span>
              {/if}
            </p>
            {#if searchResults.length > 0}
              <ul class="space-y-1">
                {#each searchResults as hit (`desktop-search-${hit.id}`)}
                  <li>
                    <a
                      href={searchResultHref(hit)}
                      title={hit.location}
                      class="block rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-muted)]"
                    >
                      <div class="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                        {#if hit.type === 'board'}
                          <Columns3 class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        {:else if hit.type === 'collection'}
                          <LayoutGrid class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        {:else if hit.type === 'link'}
                          <Link2 class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        {:else}
                          <FileText class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        {/if}
                        <span class="truncate">{hit.title}</span>
                      </div>
                      {#if hit.snippet}
                        <p class="mt-0.5 truncate pl-5 text-xs text-[var(--text-secondary)]">
                          {hit.snippet}
                        </p>
                      {/if}
                      <p class="mt-0.5 truncate pl-5 text-xs text-[var(--text-muted)]">
                        {hit.location}
                      </p>
                    </a>
                  </li>
                {/each}
              </ul>
            {:else if !searching}
              <p class="px-2 py-1.5 text-xs text-[var(--text-muted)]">
                No matching cards or links
              </p>
            {/if}
          </div>
        {/if}

        <p class="mb-2 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
          Boards
        </p>
        {#if filteredBoardTree.length > 0}
          <SidebarTree
            nodes={filteredBoardTree}
            rootTree={data.boardTree}
            {activeBoardId}
            {ancestorIds}
            forceExpand={isFiltering}
            dropTarget={isFiltering ? null : sidebarDropTarget}
            keyboardDragId={kbDrag?.id ?? null}
            keyboardDragKind={kbDrag?.kind ?? null}
            onSetDropTarget={(t) => (sidebarDropTarget = t)}
            onDrop={handleSidebarDrop}
            onToggleKeyboardDragBoard={startSidebarBoardKeyboardDrag}
            onToggleKeyboardDragColumn={startSidebarColumnKeyboardDrag}
          />
        {:else}
          <p class="px-2 py-4 text-center text-sm text-[var(--text-muted)]">
            No matching boards or columns
          </p>
        {/if}
      </div>
      <div class="space-y-0.5 border-t border-[var(--border)] p-2.5">
        <button
          type="button"
          onclick={() => (templatesOpen = true)}
          title="Manage board templates"
          class="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <span class="flex items-center gap-2">
            <LayoutTemplate class="h-3.5 w-3.5 opacity-80" />
            Templates
          </span>
          <span
            class="rounded-full bg-[var(--bg-muted)] px-1.5 py-0.5 text-sm font-medium text-[var(--text-muted)] tabular-nums"
          >
            {data.templates.length}
          </span>
        </button>
        <button
          type="button"
          onclick={() => (settingsOpen = true)}
          title="Open settings"
          class="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <span class="flex items-center gap-2">
            <Settings class="h-3.5 w-3.5 opacity-80" />
            Settings
          </span>
        </button>
      </div>
    </aside>
  {/if}

  <!-- Mobile Sidebar Drawer -->
  <!-- svelte-ignore a11y_autofocus -->
  <dialog
    bind:this={mobileDrawerEl}
    id="mobile-nav-drawer"
    aria-label="Mobile boards navigation"
    onclose={() => (mobileMenuOpen = false)}
    class="mobile-drawer md:hidden"
    {...({ closedby: 'any' } as Record<string, string>)}
  >
    <div class="flex h-full flex-col">
      <div class="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
        <div class="flex items-center gap-2.5">
          <MatryoLogo size={26} />
          <span class="text-base font-bold tracking-tight text-[var(--text-primary)]">Matryo</span>
        </div>
        <button
          type="button"
          autofocus
          onclick={() => (mobileMenuOpen = false)}
          aria-label="Close sidebar"
          title="Close sidebar"
          class="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
        <div class="border-b border-[var(--border)] px-3 py-2.5">
          <div class="relative">
            <Search
              class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              bind:value={searchQuery}
              placeholder="Search boards, cards & links…"
              aria-label="Search boards, cards, and links"
              onkeydown={(e) => {
                if (e.key === 'Escape') searchQuery = '';
              }}
              class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-1.5 pr-7 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] [&::-webkit-search-cancel-button]:hidden"
            />
            {#if isFiltering}
              <button
                type="button"
                onclick={() => (searchQuery = '')}
                aria-label="Clear filter"
            title="Clear filter"
                class="absolute top-1/2 right-1.5 inline-flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
              >
                <X class="h-3 w-3" />
              </button>
            {/if}
          </div>
        </div>
        <div class="kanban-scroll flex-1 overflow-y-auto p-3">
          {#if filteredFavorites.length > 0}
            <div class="mb-4">
              <p class="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                <span class="inline-flex shrink-0" title="Favorites">
                <Star class="h-3 w-3 fill-current text-[var(--star)]" aria-hidden="true" />
              </span>
                Favorites
              </p>
              <ul class="space-y-0.5">
                {#each filteredFavorites as fav (`mobile-${fav.kind}-${fav.id}`)}
                  <li class="group flex items-center gap-1 rounded-lg px-2 py-1 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]">
                    <a
                      href={favoriteHref(fav)}
                      title={fav.location}
                      onclick={() => (mobileMenuOpen = false)}
                      class="flex min-w-0 flex-1 items-center gap-2 py-0.5"
                    >
                      {#if fav.id === 'root'}
                        <Home class="h-3.5 w-3.5 shrink-0 opacity-80" />
                      {:else if fav.kind === 'board'}
                        <Columns3 class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      {:else if fav.kind === 'collection'}
                        <LayoutGrid class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      {:else if fav.kind === 'column'}
                        <Layers class="h-3.5 w-3.5 shrink-0 opacity-75" />
                      {:else if fav.kind === 'link'}
                        <Link2 class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      {:else}
                        <FileText class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      {/if}
                      <span class="truncate text-sm font-medium">{fav.title}</span>
                    </a>
                    <button
                      type="button"
                      onclick={() => handleUnfavorite(fav)}
                      aria-label={`Remove ${fav.title} from favorites`}
                      title="Remove from favorites"
                      class="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--star)] hover:bg-[var(--bg-surface)]"
                    >
                      <Star class="h-3 w-3 fill-current" />
                    </button>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if isFiltering && searchQuery.trim().length >= 2}
            <div class="mb-4">
              <p class="mb-1.5 flex items-center justify-between px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                <span>Matches</span>
                {#if searching}
                  <span class="font-normal normal-case">Searching…</span>
                {:else}
                  <span class="tabular-nums">{searchResults.length}</span>
                {/if}
              </p>
              {#if searchResults.length > 0}
                <ul class="space-y-1">
                  {#each searchResults as hit (`mobile-search-${hit.id}`)}
                    <li>
                      <a
                        href={searchResultHref(hit)}
                        title={hit.location}
                        onclick={() => (mobileMenuOpen = false)}
                        class="block rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-muted)]"
                      >
                        <div class="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                          {#if hit.type === 'board'}
                            <Columns3 class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          {:else if hit.type === 'collection'}
                            <LayoutGrid class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          {:else if hit.type === 'link'}
                            <Link2 class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          {:else}
                            <FileText class="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                          {/if}
                          <span class="truncate">{hit.title}</span>
                        </div>
                        {#if hit.snippet}
                          <p class="mt-0.5 truncate pl-5 text-xs text-[var(--text-secondary)]">
                            {hit.snippet}
                          </p>
                        {/if}
                        <p class="mt-0.5 truncate pl-5 text-xs text-[var(--text-muted)]">
                          {hit.location}
                        </p>
                      </a>
                    </li>
                  {/each}
                </ul>
              {:else if !searching}
                <p class="px-2 py-1.5 text-xs text-[var(--text-muted)]">
                  No matching cards or links
                </p>
              {/if}
            </div>
          {/if}

          <p class="mb-2 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Boards
          </p>
          {#if filteredBoardTree.length > 0}
            <SidebarTree
              nodes={filteredBoardTree}
              rootTree={data.boardTree}
              {activeBoardId}
              {ancestorIds}
              forceExpand={isFiltering}
              dropTarget={isFiltering ? null : sidebarDropTarget}
              keyboardDragId={kbDrag?.id ?? null}
              keyboardDragKind={kbDrag?.kind ?? null}
              onSetDropTarget={(t) => (sidebarDropTarget = t)}
              onDrop={handleSidebarDrop}
              onToggleKeyboardDragBoard={(node) => {
                mobileMenuOpen = false;
                startSidebarBoardKeyboardDrag(node);
              }}
              onToggleKeyboardDragColumn={(col) => {
                mobileMenuOpen = false;
                startSidebarColumnKeyboardDrag(col);
              }}
              onNavigate={() => (mobileMenuOpen = false)}
            />
          {:else}
            <p class="px-2 py-4 text-center text-sm text-[var(--text-muted)]">
              No matching boards or columns
            </p>
          {/if}
        </div>
        <div class="space-y-0.5 border-t border-[var(--border)] p-2.5">
          <button
            type="button"
            onclick={() => {
              mobileMenuOpen = false;
              templatesOpen = true;
            }}
            title="Manage board templates"
          class="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          >
            <span class="flex items-center gap-2">
              <LayoutTemplate class="h-3.5 w-3.5 opacity-80" />
              Templates
            </span>
            <span
              class="rounded-full bg-[var(--bg-muted)] px-1.5 py-0.5 text-sm font-medium text-[var(--text-muted)] tabular-nums"
            >
              {data.templates.length}
            </span>
          </button>
          <button
            type="button"
            onclick={() => {
              mobileMenuOpen = false;
              settingsOpen = true;
            }}
            title="Open settings"
            class="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          >
            <span class="flex items-center gap-2">
              <Settings class="h-3.5 w-3.5 opacity-80" />
              Settings
            </span>
          </button>
        </div>
      </div>
    </dialog>

  <!-- Main Workspace Area -->
  <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
    <header
      class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg-surface)] px-3 md:px-4"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <!-- Desktop sidebar toggle -->
        <button
          type="button"
          onclick={() => (sidebarOpen = !sidebarOpen)}
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          class="hidden h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] md:inline-flex"
        >
          {#if sidebarOpen}
            <PanelLeftClose class="h-4 w-4" />
          {:else}
            <PanelLeft class="h-4 w-4" />
          {/if}
        </button>

        <!-- Mobile sidebar toggle -->
        <button
          type="button"
          onclick={() => (mobileMenuOpen = true)}
          aria-label="Open boards sidebar"
          aria-controls="mobile-nav-drawer"
          aria-expanded={mobileMenuOpen}
          title="Open boards sidebar"
          class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] md:hidden"
        >
          <PanelLeft class="h-4 w-4" />
        </button>

        {#if !sidebarOpen}
          <a href="/" class="hidden shrink-0 md:inline-flex" aria-label="Matryo Home">
            <MatryoLogo size={24} />
          </a>
        {/if}

        <Breadcrumbs items={breadcrumbs} />
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <ThemeToggle />
        <button
          type="button"
          onclick={() => (settingsOpen = true)}
          title="Open settings"
          aria-label={`Open settings (${data.user.username})`}
          class="hidden h-8 cursor-pointer items-center rounded-lg bg-[var(--bg-muted)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] sm:inline-flex"
        >
          {data.user.username}
        </button>
        <button
          type="button"
          onclick={handleLogout}
          title="Sign out"
          aria-label="Sign out"
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <LogOut class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">Sign out</span>
        </button>
      </div>
    </header>

    <main class="min-h-0 flex-1 overflow-hidden">
      {@render children()}
    </main>
  </div>
</div>

<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
  {kbAnnouncement}
</div>

{#if kbDrag}
  <div
    class="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--accent)] bg-[var(--bg-surface)]/95 px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-lg backdrop-blur-xs"
  >
    Dragging “{kbDrag.title}” · Arrow keys to move · Enter/Space to drop · Esc to cancel
  </div>
{/if}

<TemplatesModal
  open={templatesOpen}
  templates={data.templates}
  onDelete={handleDeleteTemplate}
  onClose={() => (templatesOpen = false)}
/>

<SettingsModal
  open={settingsOpen}
  settings={data.settings}
  username={data.user.username}
  apiTokenStatus={data.apiTokenStatus}
  onSave={handleSaveSettings}
  onAccountUpdated={async () => {
    showToast('Account updated', 'success');
    await invalidateAll();
  }}
  onApiTokenChanged={async () => {
    await invalidateAll();
  }}
  onClose={() => (settingsOpen = false)}
/>

{#if toast}
  <Toast message={toast.message} tone={toast.tone} onClose={() => (toast = null)} />
{/if}
