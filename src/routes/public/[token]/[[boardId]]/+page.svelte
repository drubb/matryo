<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { LayoutGrid, ThumbsUp } from '@lucide/svelte';
  import { ApiError, apiRequest } from '#lib/api.js';
  import { publicBoardHref } from '#lib/hrefs.js';
  import { followPublicBoard, PublicVotes } from '#lib/public-board.svelte.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { EntrySummary, PublicEntryDetail } from '#lib/types.js';
  import { canAddVotes, describeVotesLeft, toVotingState } from '#lib/voting.js';
  import AttachmentLink from '#lib/components/AttachmentLink.svelte';
  import Breadcrumbs from '#lib/components/Breadcrumbs.svelte';
  import Column from '#lib/components/Column.svelte';
  import EntryCard from '#lib/components/EntryCard.svelte';
  import EntryDetailsModal from '#lib/components/EntryDetailsModal.svelte';
  import EntryMeta from '#lib/components/EntryMeta.svelte';
  import MatryoLogo from '#lib/components/MatryoLogo.svelte';
  import ThemeToggle from '#lib/components/ThemeToggle.svelte';
  import Toast from '#lib/components/Toast.svelte';
  import VoteControl from '#lib/components/VoteControl.svelte';

  /** A board for people who have its public link. They need no account, and can only vote if the owner allows it. */
  let { data } = $props();

  let board = $derived(data.detail.board);
  const votes = new PublicVotes();
  let columns = $derived(
    data.detail.columns.map((c) => ({ ...c, entries: c.entries.map((e) => votes.apply(e)) })),
  );
  let entries = $derived(columns.flatMap((c) => c.entries));
  let voting = $derived(data.detail.voting && toVotingState(data.detail.voting, entries));
  let labels = $derived(data.detail.labels);
  let api = $derived(`/api/public/${encodeURIComponent(data.token)}`);
  let opened = $state.raw<PublicEntryDetail | null>(null);
  /** The opened entry as it is on the board, which has its votes. */
  let openedOnBoard = $derived(entries.find((e) => e.id === opened?.entry.id));

  $effect(() => {
    const path = api;
    return untrack(() => followPublicBoard(path, data.liveVersion, refreshOpened));
  });

  const hrefOf = (boardId: string) => publicBoardHref(data.token, boardId);
  const openBoard = (boardId: string) => goto(hrefOf(boardId));

  const loadEntry = (id: string) =>
    apiRequest<PublicEntryDetail>(`${api}/entries/${encodeURIComponent(id)}`);

  /** The board only has the first lines of a text. */
  async function openEntry(entry: EntrySummary) {
    try {
      opened = await loadEntry(entry.id);
    } catch (err) {
      toasts.showError(err, m.could_not_open_this_entry());
    }
  }

  /** Visitors cannot have started to change anything, so an open entry shows changes right away. */
  async function refreshOpened() {
    const before = opened;
    if (!before) return;
    let after: PublicEntryDetail | null = before;
    try {
      after = await loadEntry(before.entry.id);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 404) return;
      after = null;
    }
    // Something else may have been opened by now, and diagrams would flicker without a reason.
    if (opened !== before || JSON.stringify(after) === JSON.stringify(before)) return;
    opened = after;
    if (!after) toasts.show(m.this_entry_is_no_longer_available(), 'info');
  }

  async function vote(entry: EntrySummary, count: number) {
    const added = count - entry.myVotes;
    if (voting && added > 0 && !canAddVotes(voting, added)) {
      toasts.show(m.you_have_no_votes_left_on_this_board(), 'info');
      return;
    }
    const button = document.activeElement as HTMLElement | null;
    votes.set(api, entry.id, count);
    await tick();
    if (document.activeElement === document.body) button?.focus();
  }

  // Cards and columns need these, but never call them where nothing can be changed.
  const never = () => {};
  const neverAsync = async () => {};
  const cardHandlers = {
    onDragStart: never,
    onDragEnd: never,
    onDragOver: never,
    onDrop: never,
    onDelete: never,
  };
  const columnHandlers = {
    draggedEntryId: null,
    draggedColumnId: null,
    entryDropTarget: null,
    columnDropTarget: null,
    onColumnDragStart: never,
    onColumnDragEnd: never,
    onColumnDragOver: never,
    onColumnDrop: never,
    onEntryDragStart: never,
    onEntryDragEnd: never,
    onEntryDragOver: never,
    onEntryDrop: never,
    onColumnAreaDragOver: never,
    onColumnAreaDrop: never,
    onRenameColumn: neverAsync,
    onDeleteColumn: never,
    onCreateEntry: neverAsync,
    onDeleteEntry: never,
  };
</script>

<svelte:head><title>{board.title}</title></svelte:head>

<div class="safe-area flex h-dvh flex-col overflow-hidden bg-[var(--bg-surface)]">
  <header
    class="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-4"
  >
    <div class="flex items-center gap-2.5">
      <MatryoLogo size={26} />
      <span class="text-base font-bold tracking-tight text-[var(--text-primary)]">Matryo</span>
    </div>
    <ThemeToggle />
  </header>

  {#key board.id}
    <main
      class="kanban-scroll flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-[var(--bg-app)]"
    >
      <Breadcrumbs items={data.detail.breadcrumbs} {hrefOf} />

      <div class="shrink-0 px-5 pb-3 {data.detail.breadcrumbs.length > 1 ? 'pt-1' : 'pt-4'}">
        <div class="flex items-center gap-2">
          {#if board.type === 'collection'}
            <span class="inline-flex shrink-0" title={m.collection()}>
              <LayoutGrid class="h-5 w-5 text-[var(--accent)]" />
            </span>
          {/if}
          <h1
            class="min-w-0 text-xl font-bold tracking-tight wrap-anywhere text-[var(--text-primary)]"
          >
            {board.title}
          </h1>
        </div>
        {#if board.description}
          <p class="mt-0.5 text-sm whitespace-pre-wrap text-[var(--text-secondary)]">
            {board.description}
          </p>
        {/if}
        {#if voting}
          <p
            role="status"
            class="mt-1 flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]"
          >
            <ThumbsUp class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {describeVotesLeft(voting) || m.you_can_vote_for_cards_and_links()}
          </p>
        {/if}
        <EntryMeta entry={board} {labels} />
      </div>

      {#if board.type === 'collection'}
        <div
          role="list"
          aria-label={m.title_entries({ title: board.title })}
          class="grid grid-cols-1 items-start gap-3 px-5 pt-1 pb-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {#each entries as entry (entry.id)}
            <EntryCard
              {...cardHandlers}
              {entry}
              {labels}
              readOnly
              voting={voting ?? undefined}
              onVote={vote}
              onEdit={openEntry}
              onOpenBoard={openBoard}
            />
          {/each}
        </div>
      {:else}
        <div
          class="kanban-scroll flex min-h-[min(22rem,100%)] flex-1 items-start gap-4 overflow-x-auto px-5 pt-1 pb-6"
        >
          {#each columns as column (column.id)}
            <Column
              {...columnHandlers}
              {column}
              {labels}
              readOnly
              voting={voting ?? undefined}
              onVote={vote}
              onEditEntry={openEntry}
              onOpenBoard={openBoard}
            />
          {/each}
        </div>
      {/if}
    </main>
  {/key}
</div>

<EntryDetailsModal entry={opened?.entry ?? null} {labels} onClose={() => (opened = null)}>
  {#snippet children()}
    {#if voting && openedOnBoard}
      {const entry = $derived(openedOnBoard)}
      <section class="space-y-2" aria-labelledby="public-votes">
        <h2 id="public-votes" class="text-xs font-medium text-[var(--text-secondary)]">
          {m.votes()} ({entry.voteCount})
        </h2>
        <VoteControl
          count={entry.myVotes}
          title={entry.title}
          stackable={voting.stackable}
          canAdd={canAddVotes(voting)}
          onChange={(count) => vote(entry, count)}
        />
        {#if voting.limit !== null}
          <p class="text-xs text-[var(--text-secondary)]">{describeVotesLeft(voting)}</p>
        {/if}
      </section>
    {/if}
    {#if opened?.attachments.length}
      <section class="space-y-2" aria-labelledby="public-files">
        <h2 id="public-files" class="text-xs font-medium text-[var(--text-secondary)]">
          {m.files()} ({opened.attachments.length})
        </h2>
        <ul
          class="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--bg-app)]"
        >
          {#each opened.attachments as attachment (attachment.id)}
            <li class="flex items-center gap-2 px-3 py-1.5">
              <AttachmentLink {attachment} href={`${api}/attachments/${attachment.id}`} />
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {/snippet}
</EntryDetailsModal>

<Toast />
