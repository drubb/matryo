<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import {
    CircleCheck,
    ExternalLink,
    FileCode2,
    FileText,
    GripVertical,
    Image as ImageIcon,
    Info,
    Columns3,
    LayoutGrid,
    Link2,
    Pencil,
    Play,
    Star,
    ThumbsUp,
    Trash2,
    Users,
    Workflow,
    X,
  } from '@lucide/svelte';
  import type { EntryLabel, EntrySummary } from '#lib/types.js';
  import type { BoardDragDrop } from '#lib/board-dnd.svelte.js';
  import { onImageError } from '#lib/image-error.js';
  import type { EntryDropMode } from '#lib/dnd.js';
  import { summarizeMarkdown } from '#lib/markdown-summary.js';
  import { thumbnailUrl } from '#lib/thumbnail-url.js';
  import { touchDrag } from '#lib/touch-drag.js';
  import { canAddVotes, type VotingState } from '#lib/voting.js';
  import EntryMeta from './EntryMeta.svelte';
  import LinkFallbackPreview from './LinkFallbackPreview.svelte';
  import VoteStepper from './VoteStepper.svelte';

  let {
    entry,
    labels,
    readOnly = false,
    isSelected,
    drag,
    isKeyboardDragging = false,
    highlighted = false,
    onToggleKeyboardDrag,
    onToggleFavorite,
    onToggleDone,
    voting,
    onVote,
    onEdit,
    onDelete,
    onOpenBoard,
    onSelect,
  }: {
    entry: EntrySummary;
    labels: EntryLabel[];
    /** For people who can only view the board. */
    readOnly?: boolean;
    /** Set while entries can be selected. The card itself does nothing then. */
    isSelected?: boolean;
    /** Absent where nothing can be dragged. */
    drag?: BoardDragDrop;
    isKeyboardDragging?: boolean;
    highlighted?: boolean;
    onToggleKeyboardDrag?: (entry: EntrySummary) => void;
    onToggleFavorite?: (entry: EntrySummary) => void;
    onToggleDone?: (entry: EntrySummary) => void;
    /** Absent where voting is turned off. */
    voting?: VotingState;
    onVote?: (entry: EntrySummary, count: number) => void;
    onEdit?: (entry: EntrySummary) => void;
    onDelete?: (entry: EntrySummary) => void;
    onOpenBoard?: (boardId: string) => void;
    onSelect?: (entry: EntrySummary, selected: boolean) => void;
  } = $props();

  let isBoard = $derived(entry.type === 'board');
  let isCollection = $derived(entry.type === 'collection');
  let isContainer = $derived(isBoard || isCollection);
  let isLink = $derived(entry.type === 'link');
  let isDragging = $derived(drag?.draggedEntryId === entry.id);
  let dropMode = $derived(
    drag?.entryDropTarget?.entryId === entry.id ? drag.entryDropTarget.mode : null,
  );
  // Board pages send a finished summary. Entries that were just created or edited have none yet.
  let mdSummary = $derived(
    entry.type !== 'card'
      ? null
      : (entry.summary ?? (entry.description ? summarizeMarkdown(entry.description) : null)),
  );
  // The mark next to the title gives way to the button, where there is one
  let canToggleDone = $derived(onToggleDone !== undefined && !readOnly);
  let titleColor = $derived(
    entry.isDone ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]',
  );
  let playing = $state(false);
  let image = $derived(entry.previewImage || mdSummary?.firstImageUrl || null);
  // The address, so that another image gets its own chance
  let brokenImage = $state<string | null>();
  let imageBroken = $derived(brokenImage === image);

  function computeMode(e: DragEvent): EntryDropMode {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
    if (isContainer && !isDragging && ratio >= 0.2 && ratio <= 0.8) {
      return 'nest';
    }
    return ratio < 0.5 ? 'before' : 'after';
  }

  function handleDragOver(e: DragEvent) {
    if (readOnly || !drag || !e.dataTransfer?.types.includes('application/x-matryo-entry')) return;
    e.preventDefault();
    e.stopPropagation();
    const mode = computeMode(e);
    e.dataTransfer.dropEffect = 'move';
    drag.onEntryDragOver(entry, mode);
  }

  function handleDrop(e: DragEvent) {
    if (readOnly || !drag || !e.dataTransfer?.types.includes('application/x-matryo-entry')) return;
    e.preventDefault();
    e.stopPropagation();
    const mode = computeMode(e);
    void drag.onEntryDrop(entry, mode, e);
  }

  function handleMainClick() {
    if (isContainer) {
      onOpenBoard?.(entry.id);
    } else {
      onEdit?.(entry);
    }
  }

  /** Otherwise there is at most a button for the minimal layout, or nothing at all. */
  let hasActions = $derived(
    !readOnly || onToggleFavorite !== undefined || (voting !== undefined && !isContainer),
  );

  let cardCount = $derived(entry.cardCount ?? 0);
  let boardCount = $derived(entry.boardCount ?? 0);
  let countsLabel = $derived.by(() => {
    const parts: string[] = [];
    if (cardCount > 0 || boardCount === 0) {
      parts.push(m.count_cards({ count: cardCount }));
    }
    if (boardCount > 0) {
      parts.push(m.count_boards({ count: boardCount }));
    }
    return parts.join(' · ');
  });

  let activeEmbedUrl = $derived.by(() => {
    if (!entry.embedUrl) return null;
    try {
      const u = new URL(entry.embedUrl);
      if (u.hostname.includes('youtube')) {
        u.searchParams.set('autoplay', '1');
      }
      return u.toString();
    } catch {
      return entry.embedUrl;
    }
  });
</script>

{#snippet doneMark()}
  {#if entry.isDone}
    <span
      class="inline-flex h-5 shrink-0 items-center {canToggleDone && isSelected === undefined
        ? 'entry-favorite transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:none)]:hidden'
        : ''}"
      title={m.is_done()}
    >
      <CircleCheck class="h-3.5 w-3.5 text-[var(--done)]" aria-hidden="true" />
    </span>
    <span class="sr-only"> {m.is_done_in_brackets()}</span>
  {/if}
{/snippet}

<div class="relative py-1">
  {#if dropMode === 'before'}
    <div
      class="pointer-events-none absolute -top-0.5 right-1 left-1 z-10 h-0.5 rounded-full bg-[var(--accent)]"
    ></div>
  {/if}

  <div
    id={`entry-${entry.id}`}
    role="listitem"
    draggable={!playing && !readOnly && drag !== undefined}
    ondragstart={(e) => drag?.onEntryDragStart(entry, e)}
    ondragend={drag?.clear}
    ondragover={handleDragOver}
    ondrop={handleDrop}
    class="entry-card group relative rounded-xl transition-all {isDragging
      ? 'opacity-40 scale-[0.98]'
      : ''}"
  >
    {#if isSelected !== undefined}
      <label class="absolute inset-0 z-10 cursor-pointer rounded-xl">
        <input
          type="checkbox"
          checked={isSelected}
          onchange={(e) => onSelect?.(entry, e.currentTarget.checked)}
          aria-label={m.select_type_title({ type: entry.type, title: entry.title })}
          class="absolute top-2 right-2 h-5 w-5 cursor-pointer accent-[var(--accent)]"
        />
      </label>
    {/if}
    <div
      inert={isSelected !== undefined}
      class="relative overflow-hidden rounded-xl border transition-all {isKeyboardDragging
        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50 ring-2 ring-[var(--accent)] shadow-md'
        : dropMode === 'nest' || highlighted || isSelected
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/50'
          : isContainer
            ? 'border-[var(--border-board)] bg-[var(--bg-board-tile)] hover:border-[var(--accent)]'
            : 'border-[var(--border)] bg-[var(--bg-card)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-card-hover)]'} shadow-xs"
    >
      {#if isLink}
        <div
          class="entry-extra relative aspect-video w-full overflow-hidden border-b border-[var(--border)] bg-[var(--bg-muted)]"
        >
          {#if playing && activeEmbedUrl}
            <iframe
              src={activeEmbedUrl}
              title={entry.title}
              class="h-full w-full border-0 bg-black"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowfullscreen
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              referrerpolicy="strict-origin-when-cross-origin"
            ></iframe>
            <button
              type="button"
              onclick={() => (playing = false)}
              aria-label={m.close_video_player()}
              title={m.close_video_player()}
              class="absolute top-1.5 right-1.5 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white transition-colors hover:bg-black"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          {:else}
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                onEdit?.(entry);
              }}
              aria-label={readOnly
                ? m.show_details_of_link_title({ title: entry.title })
                : m.edit_link_title({ title: entry.title })}
              title={readOnly ? m.show_details() : m.edit_link()}
              class="block h-full w-full cursor-pointer text-left focus-visible:outline-offset-[-2px]"
            >
              {#if entry.previewImage && !imageBroken}
                <img
                  src={thumbnailUrl(entry.previewImage)}
                  alt={entry.title}
                  loading="lazy"
                  class="h-full w-full object-cover transition-opacity hover:opacity-95"
                  referrerpolicy="no-referrer"
                  {@attach onImageError(() => (brokenImage = image))}
                />
              {:else}
                <LinkFallbackPreview
                  url={entry.url}
                  siteName={entry.siteName}
                  iconUrl={entry.siteIconUrl}
                />
              {/if}
            </button>
            {#if entry.embedUrl}
              <div
                class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20"
              >
                <button
                  type="button"
                  onclick={(e) => {
                    e.stopPropagation();
                    playing = true;
                  }}
                  aria-label={m.play_title({ title: entry.title })}
                  title={m.play_video()}
                  class="pointer-events-auto inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-text)] shadow-lg transition-transform hover:scale-105"
                >
                  <Play class="ml-0.5 h-5 w-5 fill-current" />
                </button>
              </div>
            {/if}
          {/if}
        </div>
      {/if}

      <div class="relative p-3 {isSelected === undefined || isLink ? '' : 'pr-10'}">
        <div class="entry-head flex items-start gap-1">
          {#if !readOnly}<button
              type="button"
              data-drag-handle={`entry:${entry.id}`}
              {@attach touchDrag}
              onclick={(e) => e.stopPropagation()}
              onkeydown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !isKeyboardDragging) {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleKeyboardDrag?.(entry);
                }
              }}
              aria-label={m.drag_type_title({ type: entry.type, title: entry.title })}
              aria-pressed={isKeyboardDragging}
              title={m.drag_to_move_or_press_enter_space()}
              class="-mt-0.5 -ml-1.5 inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md transition-colors active:cursor-grabbing [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {isKeyboardDragging
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
                : 'text-[var(--text-muted)]/75 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
            >
              <GripVertical class="h-3.5 w-3.5" aria-hidden="true" />
            </button>{/if}

          {#if isLink && entry.url}
            <a
              href={entry.url}
              target="_blank"
              rel="noopener noreferrer"
              class="block min-w-0 flex-1 text-left focus-visible:rounded"
            >
              <div class="flex items-start gap-1.5">
                <span class="inline-flex h-5 shrink-0 items-center" title={m.link()}>
                  <Link2 class="h-3.5 w-3.5 text-[var(--accent)]" />
                </span>
                <span
                  title={entry.title}
                  class="entry-title min-w-0 flex-1 text-sm font-medium hover:underline {titleColor}"
                >
                  {entry.title}
                  <span class="sr-only"> {m.opens_in_new_tab_in_brackets()}</span>
                </span>
                {@render doneMark()}
                {#if entry.isFavorite}
                  <span
                    class="entry-favorite inline-flex h-5 shrink-0 items-center transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:none)]:hidden"
                    title={m.favorite()}
                  >
                    <Star class="h-3.5 w-3.5 fill-current text-[var(--star)]" aria-hidden="true" />
                  </span>
                  <span class="sr-only"> {m.favorite_in_brackets()}</span>
                {/if}
                <span class="inline-flex h-5 shrink-0 items-center" title={m.opens_in_new_tab()}>
                  <ExternalLink class="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
                </span>
              </div>

              {#if entry.siteName}
                <p class="entry-extra mt-0.5 truncate text-xs font-medium text-[var(--text-muted)]">
                  {entry.siteName}
                </p>
              {/if}

              {#if entry.description}
                <p
                  class="entry-description mt-1 w-full whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]"
                >
                  {entry.description}
                </p>
              {/if}
            </a>
          {:else}
            <button
              type="button"
              onclick={handleMainClick}
              class="block min-w-0 flex-1 cursor-pointer text-left focus-visible:rounded"
            >
              <div class="flex items-start gap-1.5">
                {#if isCollection}
                  <span class="inline-flex h-5 shrink-0 items-center" title={m.collection()}>
                    <LayoutGrid class="h-3.5 w-3.5 text-[var(--accent)]" />
                  </span>
                {:else if isBoard}
                  <span class="inline-flex h-5 shrink-0 items-center" title={m.board()}>
                    <Columns3 class="h-3.5 w-3.5 text-[var(--accent)]" />
                  </span>
                {:else}
                  <span class="inline-flex h-5 shrink-0 items-center" title={m.card()}>
                    <FileText class="h-3.5 w-3.5 text-[var(--accent)]" />
                  </span>
                {/if}
                <span
                  title={entry.title}
                  class="entry-title min-w-0 flex-1 text-sm font-medium {titleColor}"
                >
                  {entry.title}
                </span>
                {@render doneMark()}
                {#if entry.isFavorite}
                  <span
                    class="entry-favorite inline-flex h-5 shrink-0 items-center transition-opacity group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:none)]:hidden"
                    title={m.favorite()}
                  >
                    <Star class="h-3.5 w-3.5 fill-current text-[var(--star)]" aria-hidden="true" />
                  </span>
                  <span class="sr-only"> {m.favorite_in_brackets()}</span>
                {/if}
              </div>

              {#if mdSummary}
                {#if mdSummary.firstImageUrl && !imageBroken}
                  <div
                    class="entry-extra mt-2 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]"
                  >
                    <img
                      src={thumbnailUrl(mdSummary.firstImageUrl)}
                      alt=""
                      loading="lazy"
                      referrerpolicy="no-referrer"
                      class="h-36 w-full object-cover"
                      {@attach onImageError(() => (brokenImage = image))}
                    />
                  </div>
                {/if}
                {#if mdSummary.plainSnippet}
                  <p
                    class="entry-description mt-1 w-full whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]"
                  >
                    {mdSummary.plainSnippet}
                  </p>
                {/if}
                {#if mdSummary.hasCode || mdSummary.hasMermaid || mdSummary.imageCount > 0}
                  <div
                    class="entry-extra mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]"
                  >
                    {#if mdSummary.hasCode}
                      <span
                        title={m.contains_code_block()}
                        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5"
                      >
                        <FileCode2 class="h-2.5 w-2.5" />
                        {m.code()}
                      </span>
                    {/if}
                    {#if mdSummary.hasMermaid}
                      <span
                        title={m.contains_diagram()}
                        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5"
                      >
                        <Workflow class="h-2.5 w-2.5" />
                        {m.diagram()}
                      </span>
                    {/if}
                    {#if mdSummary.imageCount > 0}
                      <span
                        title={m.count_images({ count: mdSummary.imageCount })}
                        class="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--bg-muted)] px-1.5 py-0.5"
                      >
                        <ImageIcon class="h-2.5 w-2.5" />
                        {mdSummary.imageCount}
                      </span>
                    {/if}
                  </div>
                {/if}
              {:else if entry.description}
                <p
                  class="entry-description mt-1 w-full whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]"
                >
                  {entry.description}
                </p>
              {/if}

              {#if isContainer}
                <div
                  class="entry-extra mt-2 flex items-center gap-2 text-xs font-medium text-[var(--accent)]"
                >
                  <span
                    title={countsLabel}
                    class="inline-flex items-center gap-1 rounded-md border border-[var(--border-board)]/60 bg-[var(--bg-surface)]/80 px-1.5 py-0.5"
                  >
                    {#if isCollection}
                      <LayoutGrid class="h-3 w-3 opacity-80" />
                    {:else}
                      <FileText class="h-3 w-3 opacity-80" />
                    {/if}
                    {countsLabel}
                  </span>
                  {#if entry.isShared}
                    <span class="inline-flex shrink-0" title={m.shared()}>
                      <Users class="h-3.5 w-3.5" aria-hidden="true" />
                      <span class="sr-only">{m.shared()}</span>
                    </span>
                  {/if}
                </div>
              {/if}
            </button>
          {/if}
        </div>

        <EntryMeta
          {entry}
          {labels}
          votes={voting ? entry.voteCount : 0}
          tasks={mdSummary && mdSummary.tasksTotal > 0
            ? { done: mdSummary.tasksDone, total: mdSummary.tasksTotal }
            : null}
        />

        {#if isSelected === undefined && (hasActions || isLink)}
          <div
            class="{hasActions
              ? ''
              : 'entry-minimal-only'} entry-actions absolute top-2 right-2 flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)]/95 p-0.5 opacity-0 shadow-xs backdrop-blur-xs transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:mt-2 [@media(hover:none)]:justify-end [@media(hover:none)]:gap-1 [@media(hover:none)]:rounded-none [@media(hover:none)]:border-0 [@media(hover:none)]:border-t [@media(hover:none)]:border-[var(--border)] [@media(hover:none)]:bg-transparent [@media(hover:none)]:px-0 [@media(hover:none)]:pt-2 [@media(hover:none)]:pb-0 [@media(hover:none)]:opacity-100 [@media(hover:none)]:shadow-none [@media(hover:none)]:backdrop-blur-none"
          >
            {#if onToggleFavorite}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite(entry);
                }}
                aria-label={entry.isFavorite
                  ? m.remove_title_from_favorites({ title: entry.title })
                  : m.add_title_to_favorites({ title: entry.title })}
                aria-pressed={Boolean(entry.isFavorite)}
                title={entry.isFavorite ? m.remove_from_favorites() : m.add_to_favorites()}
                class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-muted)] [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {entry.isFavorite
                  ? 'text-[var(--star)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
              >
                <Star class="h-3.5 w-3.5 {entry.isFavorite ? 'fill-current' : ''}" />
              </button>
            {/if}
            {#if onToggleDone && canToggleDone}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onToggleDone(entry);
                }}
                aria-label={m.title_is_done({ title: entry.title })}
                aria-pressed={entry.isDone}
                title={entry.isDone ? m.mark_as_not_done() : m.mark_as_done()}
                class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-muted)] [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {entry.isDone
                  ? 'text-[var(--done)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
              >
                <CircleCheck class="h-3.5 w-3.5" />
              </button>
            {/if}
            {#if voting?.stackable && !isContainer}
              <VoteStepper
                count={entry.myVotes}
                title={entry.title}
                canAdd={canAddVotes(voting)}
                onChange={(count) => onVote?.(entry, count)}
              />
            {:else if voting && !isContainer}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onVote?.(entry, entry.myVotes > 0 ? 0 : 1);
                }}
                aria-label={m.vote_for_title({ title: entry.title })}
                aria-pressed={entry.myVotes > 0}
                title={entry.myVotes > 0 ? m.take_back_your_vote() : m.vote()}
                class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-muted)] [@media(hover:none)]:h-8 [@media(hover:none)]:w-8 {entry.myVotes >
                0
                  ? 'text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
              >
                <ThumbsUp class="h-3.5 w-3.5 {entry.myVotes > 0 ? 'fill-current' : ''}" />
              </button>
            {/if}
            {#if readOnly && isLink}
              <!-- The image opens the details otherwise, and this layout has none -->
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onEdit?.(entry);
                }}
                aria-label={m.show_details_of_link_title({ title: entry.title })}
                title={m.show_details()}
                class="entry-minimal-only entry-open inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] [@media(hover:none)]:h-8 [@media(hover:none)]:w-8"
              >
                <Info class="h-3.5 w-3.5" />
              </button>
            {/if}
            {#if !readOnly}<button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onEdit?.(entry);
                }}
                aria-label={m.edit_type_title({ type: entry.type, title: entry.title })}
                title={m.edit_type({ type: entry.type })}
                class="entry-open inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] [@media(hover:none)]:h-8 [@media(hover:none)]:w-8"
              >
                <Pencil class="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onDelete?.(entry);
                }}
                aria-label={m.delete_type_title({ type: entry.type, title: entry.title })}
                title={m.delete_type({ type: entry.type })}
                class="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] [@media(hover:none)]:h-8 [@media(hover:none)]:w-8"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>{/if}
          </div>
        {/if}

        {#if dropMode === 'nest'}
          <div
            class="pointer-events-none mt-2 flex items-center justify-center rounded-lg border border-dashed border-[var(--accent)] bg-[var(--bg-surface)]/90 py-1 text-xs font-semibold text-[var(--accent)]"
          >
            {m.drop_inside_title({ title: entry.title })}
          </div>
        {/if}
      </div>
    </div>
  </div>

  {#if dropMode === 'after'}
    <div
      class="pointer-events-none absolute right-1 -bottom-0.5 left-1 z-10 h-0.5 rounded-full bg-[var(--accent)]"
    ></div>
  {/if}
</div>
