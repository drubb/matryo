<script lang="ts">
  import {
    Archive,
    ArrowUpDown,
    BookmarkPlus,
    Columns3,
    Ellipsis,
    History,
    LayoutGrid,
    ListChecks,
    ListFilter,
    Pencil,
    Star,
    ThumbsUp,
    Users,
  } from '@lucide/svelte';
  import { SORT_ORDERS, type BoardSort } from '#lib/board-sort.svelte.js';
  import { personName } from '#lib/people.js';
  import type { BoardAccess, BoardDetail, Label, Person } from '#lib/types.js';
  import { describeVotesLeft, type VotingState } from '#lib/voting.js';
  import Dropdown from './Dropdown.svelte';
  import EntryMeta from './EntryMeta.svelte';

  let {
    board,
    access,
    owner,
    labels,
    archivedCount,
    isShared,
    voting,
    hasPath,
    filterOpen,
    filterActive,
    sort,
    isSelecting,
    onToggleFilter,
    onToggleSelection,
    onToggleFavorite,
    onEdit,
    onShowArchive,
    onShare,
    onShowActivity,
    onConvert,
    onSetUpVoting,
    onSaveTemplate,
  }: {
    board: BoardDetail['board'];
    access: BoardAccess;
    /** Null on the user's own boards. */
    owner: Person | null;
    labels: Label[];
    archivedCount: number;
    isShared: boolean;
    /** Absent where voting is turned off. */
    voting?: VotingState;
    /** Whether the breadcrumb is shown above. */
    hasPath: boolean;
    filterOpen: boolean;
    filterActive: boolean;
    sort: BoardSort;
    isSelecting: boolean;
    onToggleFilter: () => void;
    onToggleSelection: () => void;
    onToggleFavorite: () => void;
    onEdit: () => void;
    onShowArchive: () => void;
    onShare: () => void;
    onShowActivity: () => void;
    onConvert: () => void;
    onSetUpVoting: () => void;
    onSaveTemplate: () => void;
  } = $props();

  let sortOrders = $derived(
    SORT_ORDERS.filter(({ value }) => value !== 'votes' || voting || sort.order === 'votes'),
  );
  /** Chromium applies `:focus-visible` to selection fields after a click as well. */
  let sortedByPointer = $state(false);
  let isCollection = $derived(board.type === 'collection');
  /** What is needed less often. */
  let moreActions = $derived.by(() => {
    const actions: Array<{
      icon: typeof ListFilter;
      text: string;
      label: string;
      run: () => void;
    }> = [];
    if (archivedCount > 0) {
      actions.push({
        icon: Archive,
        text: `Archive (${archivedCount})`,
        label: `Show ${archivedCount} archived ${archivedCount === 1 ? 'entry' : 'entries'}`,
        run: onShowArchive,
      });
    }
    if (isShared) {
      actions.push({
        icon: History,
        text: 'Activity',
        label: 'Show what happened on this board',
        run: onShowActivity,
      });
    }
    if (access !== 'viewer') {
      actions.push({
        icon: ThumbsUp,
        text: 'Voting',
        label: 'Set up votes for the entries on this board',
        run: onSetUpVoting,
      });
    }
    if (board.id !== 'root' && access !== 'viewer') {
      actions.push({
        icon: isCollection ? Columns3 : LayoutGrid,
        text: isCollection ? 'Convert to board' : 'Convert to collection',
        label: isCollection ? 'Convert collection to board' : 'Convert board to collection',
        run: onConvert,
      });
    }
    if (!isCollection) {
      actions.push({
        icon: BookmarkPlus,
        text: 'Save as template',
        label: 'Save board as template',
        run: onSaveTemplate,
      });
    }
    return actions;
  });
  let favoriteLabel = $derived(
    board.isFavorite ? `Remove ${board.title} from favorites` : `Add ${board.title} to favorites`,
  );

  const buttonClass = (pressed = false) => [
    'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]',
    pressed
      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
      : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]',
  ];
</script>

{#snippet action(
  ButtonIcon: typeof ListFilter,
  text: string,
  label: string,
  onclick: () => void,
  pressed?: boolean,
)}
  <button
    type="button"
    {onclick}
    title={label}
    aria-label={label}
    aria-pressed={pressed}
    class={buttonClass(pressed)}
  >
    <ButtonIcon class="h-3.5 w-3.5" aria-hidden="true" />
    <span class="hidden @lg:inline">{text}</span>
  </button>
{/snippet}

<!-- The buttons move below the title when it would get less than 16rem. -->
<div
  class="@container flex shrink-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pb-3 {hasPath
    ? 'pt-1'
    : 'pt-4'}"
>
  <div class="min-w-0 flex-1 basis-64">
    <div class="flex items-center gap-2">
      {#if isCollection}
        <span class="inline-flex shrink-0" title="Collection">
          <LayoutGrid class="h-5 w-5 text-[var(--accent)]" />
        </span>
      {/if}
      <h1
        title={board.title}
        class="truncate text-xl font-bold tracking-tight text-[var(--text-primary)]"
      >
        {board.title}
      </h1>
      <button
        type="button"
        onclick={onToggleFavorite}
        aria-label={favoriteLabel}
        aria-pressed={Boolean(board.isFavorite)}
        title={board.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
        class="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-muted)] {board.isFavorite
          ? 'text-[var(--star)]'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <Star class="h-4 w-4 {board.isFavorite ? 'fill-current' : ''}" />
      </button>
      {#if access !== 'viewer'}<button
          type="button"
          onclick={onEdit}
          aria-label="Edit title and description"
          title="Edit details"
          class="cursor-pointer rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <Pencil class="h-4 w-4" />
        </button>{/if}
    </div>
    {#if owner}
      <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
        Shared by {personName(owner)}{access === 'viewer' ? ' · You can view this board' : ''}
      </p>
    {/if}
    {#if board.description}
      <p class="mt-0.5 whitespace-pre-wrap text-sm text-[var(--text-secondary)]">
        {board.description}
      </p>
    {/if}
    {#if voting && voting.limit !== null}
      <p
        role="status"
        title="Your votes for entries on this board"
        class="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]"
      >
        <ThumbsUp class="h-3.5 w-3.5" aria-hidden="true" />
        {describeVotesLeft(voting)}
      </p>
    {/if}
    <EntryMeta entry={board} {labels} />
  </div>

  <div class="flex max-w-full flex-wrap items-center gap-2">
    {@render action(
      ListFilter,
      'Filter',
      'Filter entries',
      onToggleFilter,
      filterOpen || filterActive,
    )}
    <!-- Always shows another order than the manual one, so nobody wonders why entries are not
         where they were put. Without enough space, the manual order is only an icon. The frame shows
         the focus instead of the field inside it. -->
    <label
      title="Sort entries"
      onpointerdown={() => (sortedByPointer = true)}
      class="relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border py-1.5 pl-2.5 text-xs font-medium transition-colors hover:border-[var(--accent)] {sortedByPointer
        ? ''
        : 'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--accent)]'} {sort.active
        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
        : 'border-[var(--border)] bg-[var(--bg-surface)] pr-2.5 text-[var(--text-secondary)] @lg:pr-0'}"
    >
      <ArrowUpDown class="h-3.5 w-3.5" />
      <select
        bind:value={sort.order}
        aria-label="Sort entries"
        onkeydown={() => (sortedByPointer = false)}
        onblur={() => (sortedByPointer = false)}
        class="cursor-pointer bg-transparent pr-1.5 outline-none! {sort.active
          ? ''
          : 'absolute inset-0 w-full opacity-0 @lg:static @lg:w-auto @lg:opacity-100'}"
      >
        {#each sortOrders as { value, label } (value)}
          <option {value} class="bg-[var(--bg-surface)] text-[var(--text-primary)]">{label}</option>
        {/each}
      </select>
    </label>
    {#if access !== 'viewer'}
      {@render action(ListChecks, 'Select', 'Select entries', onToggleSelection, isSelecting)}
    {/if}
    {#if board.id !== 'root'}
      {@render action(
        Users,
        isShared ? 'Shared' : 'Share',
        owner ? 'Show who has access' : 'Share with other people',
        onShare,
      )}
    {/if}
    {#if moreActions.length > 0}
      <Dropdown label="More actions" align="end" class={buttonClass(false)}>
        {#snippet button()}
          <Ellipsis class="h-3.5 w-3.5" />
          <span class="hidden @lg:inline">More</span>
        {/snippet}
        {#snippet children(close)}
          <ul class="min-w-48">
            {#each moreActions as { icon: ActionIcon, text, label, run } (text)}
              <li>
                <button
                  type="button"
                  title={label}
                  onclick={() => {
                    close();
                    run();
                  }}
                  class="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                >
                  <ActionIcon class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {text}
                </button>
              </li>
            {/each}
          </ul>
        {/snippet}
      </Dropdown>
    {/if}
  </div>
</div>
