<script lang="ts">
  import {
    Archive,
    ArrowUpDown,
    BookmarkPlus,
    Columns3,
    History,
    LayoutGrid,
    ListChecks,
    ListFilter,
    Pencil,
    Star,
    Users,
  } from '@lucide/svelte';
  import { SORT_ORDERS, type BoardSort } from '#lib/board-sort.svelte.js';
  import { personName } from '#lib/people.js';
  import type { BoardAccess, BoardDetail, Label, Person } from '#lib/types.js';
  import EntryMeta from './EntryMeta.svelte';

  let {
    board,
    access,
    owner,
    labels,
    archivedCount,
    isShared,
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
    onSaveTemplate,
  }: {
    board: BoardDetail['board'];
    access: BoardAccess;
    /** Null on the user's own boards. */
    owner: Person | null;
    labels: Label[];
    archivedCount: number;
    isShared: boolean;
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
    onSaveTemplate: () => void;
  } = $props();

  let sortOrders = $derived(
    SORT_ORDERS.filter(({ value }) => value !== 'votes' || isShared || sort.order === 'votes'),
  );
  let isCollection = $derived(board.type === 'collection');
  let convertLabel = $derived(
    isCollection ? 'Convert collection to board' : 'Convert board to collection',
  );
  let favoriteLabel = $derived(
    board.isFavorite ? `Remove ${board.title} from favorites` : `Add ${board.title} to favorites`,
  );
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
    class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)] {pressed
      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
      : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'}"
  >
    <ButtonIcon class="h-3.5 w-3.5" aria-hidden="true" />
    <span class="hidden @2xl:inline">{text}</span>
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
      <h1 class="truncate text-xl font-bold tracking-tight text-[var(--text-primary)]">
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
    <!-- Always shows the order, so nobody wonders why entries are not where they were put. -->
    <label
      title="Sort entries"
      class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border py-1.5 pl-2.5 text-xs font-medium transition-colors focus-within:outline-2 focus-within:outline-[var(--accent)] hover:border-[var(--accent)] {sort.active
        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
        : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'}"
    >
      <ArrowUpDown class="h-3.5 w-3.5" aria-hidden="true" />
      <select
        bind:value={sort.order}
        aria-label="Sort entries"
        class="cursor-pointer bg-transparent pr-1.5 focus:outline-none"
      >
        {#each sortOrders as { value, label } (value)}
          <option {value} class="bg-[var(--bg-surface)] text-[var(--text-primary)]">{label}</option>
        {/each}
      </select>
    </label>
    {#if access !== 'viewer'}
      {@render action(ListChecks, 'Select', 'Select entries', onToggleSelection, isSelecting)}
    {/if}
    {#if archivedCount > 0}
      {@render action(
        Archive,
        `Archive (${archivedCount})`,
        `Show ${archivedCount} archived ${archivedCount === 1 ? 'entry' : 'entries'}`,
        onShowArchive,
      )}
    {/if}
    {#if board.id !== 'root'}
      {@render action(
        Users,
        isShared ? 'Shared' : 'Share',
        owner ? 'Show who has access' : 'Share with other people',
        onShare,
      )}
    {/if}
    {#if isShared}
      {@render action(History, 'Activity', 'Show what happened on this board', onShowActivity)}
    {/if}
    {#if board.id !== 'root' && access !== 'viewer'}
      {@render action(
        isCollection ? Columns3 : LayoutGrid,
        isCollection ? 'Convert to board' : 'Convert to collection',
        convertLabel,
        onConvert,
      )}
    {/if}
    {#if !isCollection}
      {@render action(BookmarkPlus, 'Save as template', 'Save board as template', onSaveTemplate)}
    {/if}
  </div>
</div>
