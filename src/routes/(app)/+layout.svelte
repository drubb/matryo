<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { setContext, untrack, type Snippet } from 'svelte';
  import { beforeNavigate, goto, invalidateAll } from '$app/navigation';
  import { page, updated } from '$app/state';
  import { Bell, LogOut, PanelLeft, PanelLeftClose, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { applyCardLayout } from '#lib/card-layout.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';
  import { KEYBOARD_DND_CONTEXT } from '#lib/dnd.js';
  import { transferPrompt } from '#lib/entry-api.svelte.js';
  import { applyFontSize } from '#lib/font-size.js';
  import { liveUpdates } from '#lib/live.js';
  import { forgetPush, resumePush } from '#lib/push.js';
  import { saveSettings } from '#lib/settings-api.js';
  import { readShortcut } from '#lib/shortcuts.js';
  import { SidebarDragController } from '#lib/sidebar-dnd.svelte.js';
  import { filterBoardTree } from '#lib/sidebar-filter.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type {
    AppSettings,
    BoardTemplate,
    BoardTreeNode,
    BreadcrumbItem,
    CurrentUser,
    FavoriteItem,
    Label,
    PublicBoardItem,
    SearchResult,
  } from '#lib/types.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import LabelsModal from '#lib/components/LabelsModal.svelte';
  import MatryoLogo from '#lib/components/MatryoLogo.svelte';
  import SearchModal from '#lib/components/SearchModal.svelte';
  import ShortcutsModal from '#lib/components/ShortcutsModal.svelte';
  import SidebarContent, { type SidebarPanel } from '#lib/components/SidebarContent.svelte';
  import TemplatesModal from '#lib/components/TemplatesModal.svelte';
  import ThemeToggle from '#lib/components/ThemeToggle.svelte';
  import Toast from '#lib/components/Toast.svelte';
  import TrashModal from '#lib/components/TrashModal.svelte';

  type AppLayoutData = {
    liveVersion: string;
    user: CurrentUser;
    boardTree: BoardTreeNode[];
    favorites: FavoriteItem[];
    publicBoards: PublicBoardItem[];
    templates: BoardTemplate[];
    labels: Label[];
    trashCount: number;
    unreadCount: number;
    settings: AppSettings;
    sharedBoardCount: number;
    hasOtherUsers: boolean;
    version: string;
  };

  let { data, children }: { data: AppLayoutData; children: Snippet } = $props();

  let sidebarOpen = $state(true);
  let mobileMenuOpen = $state(false);
  let mobileDrawerEl = $state<HTMLDialogElement | null>(null);
  let desktopSidebarEl = $state<HTMLElement | null>(null);
  let openPanel = $state<SidebarPanel | null>(null);
  let searchQuery = $state('');
  let searchResults = $state.raw<SearchResult[]>([]);
  let searching = $state(false);

  let filteredBoardTree = $derived(filterBoardTree(data.boardTree, searchQuery));
  let filteredFavorites = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.favorites.filter(
      (f) => f.title.toLowerCase().includes(q) || f.location.toLowerCase().includes(q),
    );
  });
  let filteredPublicBoards = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.publicBoards.filter((b) => b.title.toLowerCase().includes(q));
  });
  /** The board whose public link is about to be revoked. */
  let revoking = $state.raw<PublicBoardItem | null>(null);
  let activeBoardId = $derived<string | null>(page.data.boardDetail?.board.id ?? null);
  let ancestorIds = $derived(
    new Set(
      ((page.data.boardDetail?.breadcrumbs ?? []) as BreadcrumbItem[])
        .slice(0, -1)
        .filter((b) => b.kind !== 'column')
        .map((b) => b.id),
    ),
  );

  /** Items in the inbox, which can change while the rest of the page stays as it is. */
  let unread = $derived(data.unreadCount);
  let isInbox = $derived(page.route.id === '/(app)/inbox');
  let isSettings = $derived(page.route.id?.startsWith('/(app)/settings') ?? false);

  async function countUnread() {
    try {
      ({ unread } = await apiRequest<{ unread: number }>('/api/inbox'));
    } catch {
      // The number is right again after the next update
    }
  }
  $effect(() => liveUpdates.onInbox(() => void countUnread()));

  $effect(() => untrack(() => void resumePush(data.user.id)));

  // The server needs the time zone for reminders. The settings can change it later.
  $effect(() =>
    untrack(() => {
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      if (data.settings.timeZone || !timeZone) return;
      apiRequest('/api/settings', { method: 'PATCH', body: JSON.stringify({ timeZone }) }).catch(
        () => {}, // The next visit tries again
      );
    }),
  );

  const drag = new SidebarDragController({
    tree: () => data.boardTree,
    visibleTree: () => filteredBoardTree,
    sidebar: () => desktopSidebarEl,
    showSidebar: () => (sidebarOpen = true),
  });
  setContext(KEYBOARD_DND_CONTEXT, drag);

  $effect(() => untrack(() => liveUpdates.start(data.liveVersion, () => drag.active !== null)));

  // An installed app can stay open for weeks. SvelteKit looks for a new version whenever it is
  // shown again, and the next page is then loaded with the new files.
  $effect(() => {
    if (!updated.current) return;
    untrack(() =>
      toasts.show(m.matryo_was_updated(), 'info', {
        label: m.reload(),
        run: () => location.reload(),
      }),
    );
  });
  beforeNavigate(({ willUnload, to, cancel }) => {
    if (!updated.current || willUnload || !to) return;
    cancel();
    location.href = to.url.href;
  });

  $effect(() => {
    applyFontSize(data.settings.fontSize, true);
    applyCardLayout(data.settings.cardLayout, true);
  });

  $effect(() => {
    const el = mobileDrawerEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => el.close());
  });

  $effect(() => {
    if (mobileMenuOpen && !mobileDrawerEl?.open) mobileDrawerEl?.showModal();
    else if (!mobileMenuOpen && mobileDrawerEl?.open) mobileDrawerEl.close();
  });

  $effect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) mobileMenuOpen = false;
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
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
        const res = await apiRequest<{ results: SearchResult[] }>(
          `/api/search?q=${encodeURIComponent(q)}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) searchResults = res.results;
      } catch {
        // Ignore aborted or failed search requests
      } finally {
        if (!controller.signal.aborted) searching = false;
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  async function unfavorite(fav: FavoriteItem) {
    try {
      await apiRequest(
        `/api/${fav.kind === 'column' ? 'columns' : 'entries'}/${encodeURIComponent(fav.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isFavorite: false }),
        },
      );
      await invalidateAll();
    } catch (err) {
      toasts.showError(err, m.failed_to_remove_favorite());
    }
  }

  async function copyPublicLink(board: PublicBoardItem) {
    try {
      await navigator.clipboard.writeText(location.origin + board.path);
      toasts.show(m.copied_public_link_to_title({ title: board.title }), 'success');
    } catch {
      // Browsers only allow this with HTTPS
      toasts.show(m.could_not_copy_open_share_to_see(), 'error');
    }
  }

  async function revokePublicLink(board: PublicBoardItem) {
    try {
      await apiRequest(`/api/boards/${encodeURIComponent(board.id)}/public-link`, {
        method: 'DELETE',
      });
      toasts.show(m.revoked_public_link_to_title({ title: board.title }), 'success');
    } catch (err) {
      toasts.showError(err, m.failed_to_revoke_the_public_link());
    }
    await invalidateAll();
  }

  async function deleteTemplate(template: BoardTemplate) {
    try {
      await apiRequest(`/api/templates/${encodeURIComponent(template.id)}`, { method: 'DELETE' });
      toasts.show(m.deleted_template_name({ name: template.name }), 'success');
      await invalidateAll();
    } catch (err) {
      toasts.showError(err, m.failed_to_delete_template());
    }
  }

  async function shareTemplate(template: BoardTemplate, isShared: boolean) {
    try {
      await apiRequest(`/api/templates/${encodeURIComponent(template.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isShared }),
      });
      toasts.show(
        isShared
          ? m.everyone_can_use_name_now({ name: template.name })
          : m.only_you_can_use_name_now({ name: template.name }),
        'success',
      );
      await invalidateAll();
    } catch (err) {
      toasts.showError(err, m.failed_to_update_template());
    }
  }

  /** A dialog reports that it closed only after another one may have been opened instead. */
  function closePanel(panel: SidebarPanel) {
    if (openPanel === panel) openPanel = null;
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (drag.active) {
      drag.handleKeyDown(e);
      return;
    }
    const shortcut = readShortcut(e, data.settings.singleKeyShortcuts);
    if (shortcut !== 'search' && shortcut !== 'help') return;
    e.preventDefault();
    openPanel = shortcut === 'search' ? 'search' : 'shortcuts';
  }

  async function logout() {
    await forgetPush();
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      await goto('/login', { invalidateAll: true });
    }
  }
</script>

<svelte:window
  onkeydown={handleKeyDown}
  onfocusin={drag.handleOutsideInteraction}
  onpointerdown={drag.handleOutsideInteraction}
/>

{#snippet sidebar(onNavigate?: () => void)}
  <SidebarContent
    bind:query={searchQuery}
    boardTree={data.boardTree}
    filteredTree={filteredBoardTree}
    favorites={filteredFavorites}
    publicBoards={filteredPublicBoards}
    {searchResults}
    {searching}
    {activeBoardId}
    isMyWork={page.route.id === '/(app)/my-work'}
    {isSettings}
    {ancestorIds}
    counts={{
      labels: data.labels.length,
      templates: data.templates.length,
      trash: data.trashCount,
    }}
    {drag}
    onUnfavorite={unfavorite}
    onCopyPublicLink={copyPublicLink}
    onRevokePublicLink={(board) => (revoking = board)}
    onOpenPanel={(panel) => (openPanel = panel)}
    {onNavigate}
  />
{/snippet}

<div class="safe-area flex h-dvh overflow-hidden bg-[var(--bg-surface)]">
  <!-- Desktop Sidebar -->
  {#if sidebarOpen}
    <aside
      bind:this={desktopSidebarEl}
      aria-label={m.boards_navigation()}
      class="hidden w-56 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] md:flex"
    >
      <div class="flex h-14 shrink-0 items-center gap-2.5 border-b border-[var(--border)] px-4">
        <MatryoLogo size={26} />
        <a href="/" class="text-base font-bold tracking-tight text-[var(--text-primary)]">
          Matryo
        </a>
      </div>
      {@render sidebar()}
    </aside>
  {/if}

  <!-- Mobile Sidebar Drawer -->
  <!-- svelte-ignore a11y_autofocus -->
  <dialog
    bind:this={mobileDrawerEl}
    id="mobile-nav-drawer"
    aria-label={m.mobile_boards_navigation()}
    onclose={() => (mobileMenuOpen = false)}
    class="mobile-drawer md:hidden"
    {...{ closedby: 'any' } as Record<string, string>}
  >
    <div class="flex h-full flex-col">
      <div
        class="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border)] px-4"
      >
        <div class="flex items-center gap-2.5">
          <MatryoLogo size={26} />
          <span class="text-base font-bold tracking-tight text-[var(--text-primary)]">Matryo</span>
        </div>
        <button
          type="button"
          autofocus
          onclick={() => (mobileMenuOpen = false)}
          aria-label={m.close_sidebar()}
          title={m.close_sidebar()}
          class="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
      {#if mobileMenuOpen}
        {@render sidebar(() => (mobileMenuOpen = false))}
      {/if}
    </div>
  </dialog>

  <!-- Main Workspace Area -->
  <div class="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-app)]">
    <header
      class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg-surface)] px-3 md:px-4"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <!-- Desktop sidebar toggle -->
        <button
          type="button"
          onclick={() => (sidebarOpen = !sidebarOpen)}
          aria-label={sidebarOpen ? m.hide_sidebar() : m.show_sidebar()}
          title={sidebarOpen ? m.hide_sidebar() : m.show_sidebar()}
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
          aria-label={m.open_boards_sidebar()}
          aria-controls="mobile-nav-drawer"
          aria-expanded={mobileMenuOpen}
          title={m.open_boards_sidebar()}
          class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] md:hidden"
        >
          <PanelLeft class="h-4 w-4" />
        </button>

        <a
          href="/"
          class="inline-flex shrink-0 {sidebarOpen ? 'md:hidden' : ''}"
          aria-label={m.matryo_home()}
        >
          <MatryoLogo size={24} />
        </a>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <a
          href="/inbox"
          title={m.inbox()}
          aria-label={unread > 0 ? m.inbox_unread_unread({ unread }) : m.inbox()}
          aria-current={isInbox ? 'page' : undefined}
          class="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-muted)] {isInbox
            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}"
        >
          <Bell class="h-4 w-4" />
          {#if unread > 0}
            <span
              class="absolute -top-1 -right-1 min-w-4 rounded-full bg-[var(--accent)] px-1 text-center text-xs leading-4 font-semibold text-[var(--accent-text)] tabular-nums"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          {/if}
        </a>
        <ThemeToggle />
        <a
          href="/settings"
          title={m.open_settings()}
          aria-label={m.open_settings_username({ username: data.user.username })}
          aria-current={isSettings ? 'page' : undefined}
          class="hidden h-8 items-center rounded-lg px-2.5 text-xs font-medium transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] sm:inline-flex {isSettings
            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'bg-[var(--bg-muted)] text-[var(--text-secondary)]'}"
        >
          <span class="max-w-40 truncate">{data.user.displayName || data.user.username}</span>
        </a>
        <button
          type="button"
          onclick={logout}
          title={m.sign_out()}
          aria-label={m.sign_out()}
          class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <LogOut class="h-3.5 w-3.5" />
          <span class="hidden lg:inline">{m.sign_out()}</span>
        </button>
      </div>
    </header>

    <main class="min-h-0 flex-1 overflow-hidden">
      {@render children()}
    </main>
  </div>
</div>

<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
  {drag.announcement}
</div>

{#if drag.active}
  <div
    class="pointer-events-none fixed bottom-[calc(1rem+var(--safe-bottom))] left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--accent)] bg-[var(--bg-surface)]/95 px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-lg backdrop-blur-xs"
  >
    {m.dragging_title_arrow_keys_to_move_enter({ title: drag.active.title })}
  </div>
{/if}

<SearchModal
  open={openPanel === 'search'}
  initialQuery={searchQuery}
  onClose={() => closePanel('search')}
/>

<LabelsModal
  open={openPanel === 'labels'}
  labels={data.labels}
  onClose={() => closePanel('labels')}
/>

<TrashModal open={openPanel === 'trash'} onClose={() => closePanel('trash')} />

<TemplatesModal
  open={openPanel === 'templates'}
  templates={data.templates}
  canShare={data.hasOtherUsers}
  isAdmin={data.user.role === 'admin'}
  onShare={shareTemplate}
  onDelete={deleteTemplate}
  onClose={() => closePanel('templates')}
/>

<ShortcutsModal
  open={openPanel === 'shortcuts'}
  singleKeys={data.settings.singleKeyShortcuts}
  onChange={(singleKeyShortcuts) =>
    saveSettings({ singleKeyShortcuts }).catch((err) =>
      toasts.showError(err, m.failed_to_save_settings()),
    )}
  onClose={() => closePanel('shortcuts')}
/>

<ConfirmDialog
  open={transferPrompt.current !== null}
  title={m.move_to_another_owner()}
  message={transferPrompt.current?.message ?? ''}
  confirmLabel={m.move()}
  onConfirm={() => transferPrompt.current?.answer(true)}
  onCancel={() => transferPrompt.current?.answer(false)}
/>

<ConfirmDialog
  open={revoking !== null}
  title={m.revoke_public_link_question()}
  message={m.the_public_link_to_title_stops_working({ title: revoking?.title ?? '' })}
  confirmLabel={m.revoke()}
  destructive
  onConfirm={() => {
    const board = revoking;
    revoking = null;
    if (board) void revokePublicLink(board);
  }}
  onCancel={() => (revoking = null)}
/>

<Toast />
