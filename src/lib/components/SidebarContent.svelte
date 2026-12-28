<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import {
    CalendarCheck,
    Copy,
    Globe,
    LayoutTemplate,
    Search,
    Settings,
    SlidersHorizontal,
    Star,
    Tag,
    Trash2,
    X,
  } from '@lucide/svelte';
  import { isContainerType } from '#lib/board-state.svelte.js';
  import { boardHref, entryHref } from '#lib/hrefs.js';
  import { formatDay } from '#lib/time.js';
  import type { SidebarDragController } from '#lib/sidebar-dnd.svelte.js';
  import type { BoardTreeNode, FavoriteItem, PublicBoardItem, SearchResult } from '#lib/types.js';
  import EntryTypeIcon from './EntryTypeIcon.svelte';
  import SidebarTree from './SidebarTree.svelte';

  export type SidebarPanel = 'search' | 'shortcuts' | 'labels' | 'templates' | 'trash';

  let {
    query = $bindable(),
    boardTree,
    filteredTree,
    favorites,
    publicBoards,
    searchResults,
    searching,
    activeBoardId,
    isMyWork,
    isSettings,
    ancestorIds,
    counts,
    drag,
    onUnfavorite,
    onCopyPublicLink,
    onRevokePublicLink,
    onOpenPanel,
    onNavigate = () => {},
  }: {
    query: string;
    boardTree: BoardTreeNode[];
    filteredTree: BoardTreeNode[];
    favorites: FavoriteItem[];
    /** The user's own boards that have a public link. */
    publicBoards: PublicBoardItem[];
    searchResults: SearchResult[];
    searching: boolean;
    /** Null on pages that do not show a board. */
    activeBoardId: string | null;
    isMyWork: boolean;
    isSettings: boolean;
    ancestorIds: Set<string>;
    counts: Partial<Record<SidebarPanel, number>>;
    drag: SidebarDragController;
    onUnfavorite: (favorite: FavoriteItem) => void;
    onCopyPublicLink: (board: PublicBoardItem) => void;
    onRevokePublicLink: (board: PublicBoardItem) => void;
    onOpenPanel: (panel: SidebarPanel) => void;
    /** Called when an action leaves the sidebar, so the mobile drawer can close. */
    onNavigate?: () => void;
  } = $props();

  const uid = $props.id();
  const publicButtonClass =
    'inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 hover:bg-[var(--bg-surface)] [@media(hover:none)]:opacity-100';

  let isFiltering = $derived(query.trim().length > 0);

  const PANELS: Array<{
    id: SidebarPanel;
    label: string;
    hint: string;
    icon: typeof Settings;
  }> = [
    { id: 'labels', label: m.labels(), hint: m.manage_labels(), icon: Tag },
    {
      id: 'templates',
      label: m.templates(),
      hint: m.manage_board_templates(),
      icon: LayoutTemplate,
    },
    { id: 'trash', label: m.trash(), hint: m.restore_deleted_items(), icon: Trash2 },
  ];

  let trees = $derived([
    { title: m.boards(), nodes: filteredTree.filter((n) => !n.owner) },
    { title: m.shared_with_me(), nodes: filteredTree.filter((n) => n.owner) },
  ]);

  function favoriteHref(fav: FavoriteItem): string {
    if (fav.kind === 'column') return `${boardHref(fav.boardId)}#col-${fav.id}`;
    return entryHref({ ...fav, type: fav.kind });
  }
</script>

<div class="flex items-center gap-1.5 border-b border-[var(--border)] px-3 py-2.5">
  <div class="relative min-w-0 flex-1">
    <Search
      class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
    />
    <input
      type="search"
      bind:value={query}
      placeholder={m.search_boards_cards_links()}
      aria-label={m.search_boards_cards_and_links()}
      title={m.search_boards_cards_and_links()}
      onkeydown={(e) => {
        if (e.key === 'Escape' && query) {
          e.preventDefault();
          query = '';
        }
      }}
      class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-1.5 pr-7 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] [&::-webkit-search-cancel-button]:hidden"
    />
    {#if isFiltering}
      <button
        type="button"
        onclick={() => (query = '')}
        aria-label={m.clear_filter()}
        title={m.clear_filter()}
        class="absolute top-1/2 right-1.5 inline-flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-3 w-3" />
      </button>
    {/if}
  </div>
  <button
    type="button"
    onclick={() => {
      onNavigate();
      onOpenPanel('search');
    }}
    aria-label={m.search_with_filters()}
    title={m.search_with_filters()}
    class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
  >
    <SlidersHorizontal class="h-4 w-4" aria-hidden="true" />
  </button>
</div>

<div class="kanban-scroll flex-1 overflow-y-auto p-3">
  <a
    href="/my-work"
    title={m.due_and_assigned_entries_from_all_boards()}
    aria-current={isMyWork ? 'page' : undefined}
    onclick={onNavigate}
    class="mb-4 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors {isMyWork
      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
  >
    <CalendarCheck class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    {m.my_work()}
  </a>
  {#if favorites.length > 0}
    <div class="mb-4">
      <p
        class="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase"
      >
        <span class="inline-flex shrink-0" title={m.favorites()}>
          <Star class="h-3 w-3 fill-current text-[var(--star)]" aria-hidden="true" />
        </span>
        {m.favorites()}
      </p>
      <ul class="space-y-0.5">
        {#each favorites as fav (`${fav.kind}-${fav.id}`)}
          <li
            class="group flex items-center gap-1 rounded-lg px-2 py-1 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          >
            <a
              href={favoriteHref(fav)}
              title={fav.location}
              onclick={onNavigate}
              class="flex min-w-0 flex-1 items-center gap-2 py-0.5"
            >
              <EntryTypeIcon type={fav.kind} isHome={fav.id === 'root'} />
              <span class="truncate text-sm font-medium">{fav.title}</span>
            </a>
            <button
              type="button"
              onclick={() => onUnfavorite(fav)}
              aria-label={m.remove_title_from_favorites({ title: fav.title })}
              title={m.remove_from_favorites()}
              class="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--star)] opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 hover:bg-[var(--bg-surface)] [@media(hover:none)]:opacity-100"
            >
              <Star class="h-3 w-3 fill-current" />
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if query.trim().length >= 2}
    <div class="mb-4">
      <p
        class="mb-1.5 flex items-center justify-between px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase"
      >
        <span>{m.matches()}</span>
        {#if searching}
          <span class="font-normal normal-case">{m.searching()}</span>
        {:else}
          <span class="tabular-nums">{searchResults.length}</span>
        {/if}
      </p>
      {#if searchResults.length > 0}
        <ul class="space-y-1">
          {#each searchResults as hit (hit.id)}
            <li>
              <a
                href={entryHref(hit)}
                title={hit.location}
                onclick={onNavigate}
                class="block rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-muted)]"
              >
                <div
                  class="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]"
                >
                  <EntryTypeIcon type={hit.type} />
                  <span class="truncate">{hit.title}</span>
                </div>
                {#if hit.snippet}
                  <p class="mt-0.5 truncate pl-5 text-xs text-[var(--text-secondary)]">
                    {hit.isComment ? m.comment() : ''}{hit.snippet}
                  </p>
                {/if}
                <p class="mt-0.5 truncate pl-5 text-xs text-[var(--text-muted)]">
                  {hit.archived ? m.archived() : ''}{hit.location}
                </p>
              </a>
            </li>
          {/each}
        </ul>
      {:else if !searching}
        <p class="px-2 py-1.5 text-xs text-[var(--text-muted)]">{m.no_matching_cards_or_links()}</p>
      {/if}
    </div>
  {/if}

  {#each trees as { title, nodes } (title)}
    {#if nodes.length > 0}
      <div class="mb-4">
        <p
          class="mb-2 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase"
        >
          {title}
        </p>
        <SidebarTree
          {nodes}
          label={title}
          rootTree={boardTree}
          {activeBoardId}
          {ancestorIds}
          forceExpand={isFiltering}
          dropTarget={isFiltering ? null : drag.sidebarDropTarget}
          keyboardDragId={drag.active?.id ?? null}
          keyboardDragKind={drag.active?.kind ?? null}
          onSetDropTarget={(target) => (drag.sidebarDropTarget = target)}
          onDrop={drag.handleDrop}
          onToggleKeyboardDragBoard={(node) => {
            onNavigate();
            drag.startBoard(node);
          }}
          onToggleKeyboardDragColumn={(column) => {
            onNavigate();
            drag.startColumn(column);
          }}
          {onNavigate}
        />
      </div>
    {/if}
  {/each}
  {#if publicBoards.length > 0}
    <section aria-labelledby={`${uid}-public`} class="mb-4">
      <h2
        id={`${uid}-public`}
        class="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase"
      >
        <Globe class="h-3 w-3 shrink-0" aria-hidden="true" />
        {m.public_boards()}
      </h2>
      <ul class="space-y-0.5">
        {#each publicBoards as board (board.id)}
          <li
            class="group flex items-center gap-0.5 rounded-lg px-2 py-1 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          >
            <a
              href={boardHref(board.id)}
              title={[
                `${board.location} › ${board.title}`,
                ...(board.expiresAt ? [m.expires_day({ day: formatDay(board.expiresAt) })] : []),
              ].join(' · ')}
              onclick={onNavigate}
              class="flex min-w-0 flex-1 items-center gap-2 py-0.5"
            >
              <EntryTypeIcon type={board.type} />
              <span class="truncate text-sm font-medium">{board.title}</span>
            </a>
            <button
              type="button"
              onclick={() => onCopyPublicLink(board)}
              aria-label={m.copy_public_link_to_title({ title: board.title })}
              title={m.copy_public_link()}
              class="{publicButtonClass} hover:text-[var(--accent)]"
            >
              <Copy class="h-3 w-3" />
            </button>
            <button
              type="button"
              onclick={() => onRevokePublicLink(board)}
              aria-label={m.revoke_public_link_to_title({ title: board.title })}
              title={m.revoke_public_link()}
              class="{publicButtonClass} hover:text-[var(--danger)]"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
  {#if filteredTree.length === 0}
    <p class="px-2 py-4 text-center text-sm text-[var(--text-muted)]">
      {m.no_matching_boards_or_columns()}
    </p>
  {/if}
</div>

<div class="space-y-0.5 border-t border-[var(--border)] p-2.5">
  {#each PANELS as { id, label, hint, icon: PanelIcon } (id)}
    <button
      type="button"
      onclick={() => {
        onNavigate();
        onOpenPanel(id);
      }}
      title={hint}
      class="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
    >
      <span class="flex items-center gap-2">
        <PanelIcon class="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
        {label}
      </span>
      {#if counts[id]}
        <span
          class="rounded-full bg-[var(--bg-muted)] px-1.5 py-0.5 text-xs font-medium text-[var(--text-muted)] tabular-nums"
        >
          {counts[id]}
        </span>
      {/if}
    </button>
  {/each}
  <a
    href="/settings"
    title={m.open_settings()}
    aria-current={isSettings ? 'page' : undefined}
    onclick={onNavigate}
    class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors {isSettings
      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
  >
    <Settings class="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
    {m.settings()}
  </a>
</div>
