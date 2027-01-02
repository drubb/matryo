<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { beforeNavigate, invalidateAll } from '$app/navigation';
  import {
    Archive,
    ArchiveRestore,
    Columns3,
    CopyPlus,
    FileText,
    LayoutGrid,
    Link2,
    LoaderCircle,
    RefreshCw,
    Trash2,
    X,
  } from '@lucide/svelte';
  import type {
    BoardTreeNode,
    EntryCounts,
    EntrySummary,
    EntryVersion,
    Label,
    LinkPreview,
    Person,
    UpdateEntryPayload,
  } from '#lib/types.js';
  import { ApiError, apiRequest } from '#lib/api.js';
  import { collectMoveBoardOptions } from '#lib/dnd.js';
  import { isDoneAfterMove } from '#lib/done.js';
  import { onImageError } from '#lib/image-error.js';
  import { personName } from '#lib/people.js';
  import { deriveEmbedUrl } from '#lib/url.js';
  import type { VotingState } from '#lib/voting.js';
  import AssigneePicker from './AssigneePicker.svelte';
  import AttachmentList from './AttachmentList.svelte';
  import CommentList from './CommentList.svelte';
  import LabelPicker from './LabelPicker.svelte';
  import LinkFallbackPreview from './LinkFallbackPreview.svelte';
  import MarkdownEditor from './MarkdownEditor.svelte';
  import VersionList from './VersionList.svelte';
  import VoteList from './VoteList.svelte';

  let {
    open = false,
    entry = null,
    currentBoardId,
    currentColumnId = null,
    currentIndex = 0,
    localColumns = [],
    isSorted = false,
    voting,
    boardTree = [],
    owner = null,
    labels,
    onCountsChanged,
    onSave,
    onArchive,
    onDuplicate,
    onDelete,
    onClose,
  }: {
    open: boolean;
    entry: EntrySummary | null;
    currentBoardId: string;
    currentColumnId?: string | null;
    currentIndex?: number;
    localColumns?: Array<{ id: string; title: string; itemCount: number }>;
    boardTree: BoardTreeNode[];
    /** Whether the board is shown in another order than the one set by hand. */
    isSorted?: boolean;
    /** Absent where voting is turned off. */
    voting?: VotingState;
    /** Owner of the board, if it belongs to somebody else. */
    owner?: Person | null;
    labels: Label[];
    onCountsChanged?: (entryId: string, counts: EntryCounts) => void;
    onSave: (patch: UpdateEntryPayload) => Promise<void>;
    onArchive?: (entry: EntrySummary, archived: boolean) => Promise<void>;
    onDuplicate?: (entry: EntrySummary) => Promise<void>;
    onDelete?: (entry: EntrySummary) => void;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let keepEditingBtn = $state<HTMLButtonElement | null>(null);
  let title = $state('');
  let description = $state('');
  let linkUrl = $state('');
  let metadataSourceUrl = $state('');
  let previewImage = $state<string | null>(null);
  let siteName = $state<string | null>(null);
  let embedUrl = $state<string | null>(null);
  let dueDate = $state('');
  let isDone = $state(false);
  /** What was loaded or chosen by hand, while `isDone` also follows the column that is chosen. */
  let chosenDone = false;
  let labelIds = $state<string[]>([]);
  let assigneeIds = $state<number[]>([]);
  let hasUnsavedComment = $state(false);
  let commentList = $state<ReturnType<typeof CommentList> | null>(null);
  let attachmentList = $state<ReturnType<typeof AttachmentList> | null>(null);
  let attaching = $state(false);
  let isDropTarget = $state(false);
  /** URL of a preview image that failed to load. The image itself stays part of the entry. */
  let brokenImage = $state<string | null>(null);
  /** The version of the entry that the fields were filled from. */
  let base = $state.raw<EntrySummary | null>(null);
  let conflict = $state(false);
  let targetBoardId = $state('');
  let targetColumnId = $state('');
  let targetPosition = $state('0');
  let fetching = $state(false);
  let uploading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let confirmingDiscard = $state(false);
  let pendingPreviewText = $state<{ title: string; description: string } | null>(null);
  let initialSnapshot = $state('');
  let wasOpen = false;

  let isRoot = $derived(entry?.id === 'root');
  let isArchived = $derived(Boolean(entry?.archivedAt));
  let isContainer = $derived(entry?.type === 'board' || entry?.type === 'collection');
  let showComments = $derived(!isContainer);
  /** Cards and links have their details next to the text if there is enough space. */
  let isWide = $derived(!isContainer);

  const headingId = `entry-modal-title-${Math.random().toString(36).slice(2, 9)}`;

  function makeSnapshot(): string {
    return JSON.stringify({
      title,
      description,
      linkUrl: linkUrl.trim(),
      previewImage,
      siteName,
      embedUrl,
      dueDate,
      isDone,
      labelIds: labelIds.toSorted(),
      assigneeIds: assigneeIds.toSorted((a, b) => a - b),
      targetBoardId,
      targetColumnId,
      targetPosition,
    });
  }

  let isDirty = $derived(
    open &&
      initialSnapshot !== '' &&
      (makeSnapshot() !== initialSnapshot || (showComments && hasUnsavedComment)),
  );

  beforeNavigate(({ cancel }) => {
    if (!isDirty) return;
    if (!window.confirm(m.you_have_unsaved_changes_discard_them_and())) {
      cancel();
    }
  });

  $effect(() => {
    if (confirmingDiscard && keepEditingBtn) {
      keepEditingBtn.focus();
    }
  });

  $effect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  });

  function handleDialogKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && isDirty) {
      e.preventDefault();
      e.stopPropagation();
      confirmingDiscard = true;
    }
  }

  function closeImmediately() {
    confirmingDiscard = false;
    dialogEl?.close();
  }

  function requestClose() {
    if (isDirty) {
      confirmingDiscard = true;
      return;
    }
    closeImmediately();
  }

  // Always use pointer-based backdrop dismissal so unsaved edits can be confirmed
  // before closing (native closedby="any" bypasses cancel in some browsers).
  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    const isOutside = (e: PointerEvent): boolean => {
      if (e.target !== el && e.target instanceof Node && el.contains(e.target)) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && el.open) {
        requestClose();
      }
      pressedOutside = false;
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointerup', onPointerUp);
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerup', onPointerUp);
    };
  });

  function fillFrom(source: EntrySummary) {
    base = source;
    title = source.title;
    description = source.description;
    linkUrl = source.url ?? '';
    metadataSourceUrl = linkUrl.trim();
    previewImage = source.previewImage ?? null;
    siteName = source.siteName ?? null;
    embedUrl = source.embedUrl ?? null;
    dueDate = source.dueDate ?? '';
    isDone = source.isDone;
    chosenDone = source.isDone;
    labelIds = source.labelIds;
    assigneeIds = source.assignees.map((p) => p.id);
    brokenImage = null;
    conflict = false;
    pendingPreviewText = null;
  }

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    if (open && entry) {
      if (!wasOpen) {
        wasOpen = true;
        fillFrom(entry);
        targetBoardId = currentBoardId;
        targetColumnId = currentColumnId ?? '';
        targetPosition = String(currentIndex);
        error = '';
        saving = false;
        fetching = false;
        uploading = false;
        confirmingDiscard = false;
        hasUnsavedComment = false;
        initialSnapshot = makeSnapshot();
      }
      if (!el.open) {
        el.showModal();
      }
    } else {
      wasOpen = false;
      base = null;
      confirmingDiscard = false;
      if (el.open) {
        el.close();
      }
    }
  });

  let moveTargets = $derived(
    collectMoveBoardOptions(
      boardTree,
      entry?.type === 'board' || entry?.type === 'collection' ? [entry.id] : [],
      owner?.id,
    ),
  );

  let selectedTargetBoard = $derived(moveTargets.find((b) => b.id === targetBoardId) ?? null);
  let selectedTargetColumns = $derived(selectedTargetBoard?.columns ?? []);
  let isSameBoard = $derived(targetBoardId === currentBoardId);
  let isSameColumn = $derived(
    isSameBoard && (currentColumnId === null || targetColumnId === currentColumnId),
  );
  function positionLabel(index: number): string {
    let position = String(index + 1);
    if (index === 0) position = m.position_top({ position });
    else if (index === exactPositionCount - 1) position = m.position_bottom({ position });
    return isSameColumn && index === currentIndex ? m.position_current({ position }) : position;
  }

  let exactPositionCount = $derived.by(() => {
    if (!entry || isRoot || entry.id === currentBoardId || !isSameBoard) return 0;
    const col = localColumns.find((c) => c.id === targetColumnId);
    if (!col) return 0;
    return isSameColumn ? col.itemCount : col.itemCount + 1;
  });

  /** Shows what the chosen column does, so that nothing else is saved than what can be seen. */
  function followColumn() {
    const marksDone = (columnId: string | null) =>
      moveTargets.some((b) => b.columns.some((c) => c.id === columnId && c.marksDone));
    isDone = isSameColumn
      ? chosenDone
      : isDoneAfterMove(
          chosenDone,
          { boardId: currentBoardId, marksDone: marksDone(currentColumnId) },
          { boardId: targetBoardId, marksDone: marksDone(targetColumnId) },
        );
  }

  function handleTargetBoardChange() {
    const board = moveTargets.find((b) => b.id === targetBoardId);
    if (!board) return;
    if (board.type === 'board' && board.columns.length > 0) {
      if (board.id === currentBoardId && currentColumnId) {
        targetColumnId = currentColumnId;
        targetPosition = String(currentIndex);
      } else {
        targetColumnId = board.columns[0].id;
        targetPosition = board.id === currentBoardId ? '0' : 'top';
      }
    } else {
      targetColumnId = '';
      targetPosition = board.id === currentBoardId ? String(currentIndex) : 'top';
    }
    followColumn();
  }

  function handleTargetColumnChange() {
    if (isSameBoard && targetColumnId === currentColumnId) {
      targetPosition = String(currentIndex);
    } else if (isSameBoard) {
      targetPosition = '0';
    } else {
      targetPosition = 'top';
    }
    followColumn();
  }

  function handleDialogCancel(e: Event) {
    if (isDirty) {
      e.preventDefault();
      confirmingDiscard = true;
    }
  }

  function handleDialogClose() {
    if (dialogEl) dialogEl.returnValue = '';
    confirmingDiscard = false;
    onClose();
  }

  function handleLinkUrlInput() {
    const cleanUrl = linkUrl.trim();
    if (cleanUrl !== metadataSourceUrl) {
      previewImage = null;
      siteName = null;
      embedUrl = cleanUrl ? deriveEmbedUrl(cleanUrl) : null;
      pendingPreviewText = null;
    }
  }

  async function refreshPreview() {
    const cleanUrl = linkUrl.trim();
    if (!cleanUrl || fetching) return;
    fetching = true;
    error = '';
    pendingPreviewText = null;
    try {
      const preview = await apiRequest<LinkPreview>('/api/links/preview', {
        method: 'POST',
        body: JSON.stringify({ url: cleanUrl }),
      });
      const urlChanged = cleanUrl !== metadataSourceUrl;
      metadataSourceUrl = cleanUrl;

      // Preserve existing user-authored title & description by default; fill only empty fields.
      const nextTitle = title.trim() ? title : preview.title;
      const nextDesc = description.trim() ? description : preview.description;
      const titleDiffers = Boolean(title.trim()) && preview.title && preview.title !== title.trim();
      const descDiffers =
        Boolean(description.trim()) &&
        Boolean(preview.description) &&
        preview.description !== description.trim();

      title = nextTitle;
      description = nextDesc;
      if (titleDiffers || descDiffers) {
        pendingPreviewText = {
          title: preview.title || title,
          description: preview.description || description,
        };
      }

      previewImage = urlChanged ? preview.previewImage : (preview.previewImage ?? previewImage);
      siteName = urlChanged ? preview.siteName : (preview.siteName ?? siteName);
      embedUrl = urlChanged ? preview.embedUrl : (preview.embedUrl ?? deriveEmbedUrl(cleanUrl));
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_refresh_preview();
    } finally {
      fetching = false;
    }
  }

  function applyPendingPreviewText() {
    if (!pendingPreviewText) return;
    if (pendingPreviewText.title) title = pendingPreviewText.title;
    description = pendingPreviewText.description;
    pendingPreviewText = null;
  }

  /** Puts an earlier version into the form. It is stored like any other change. */
  function applyVersion(version: EntryVersion) {
    title = version.title;
    description = version.description;
    if (version.url && version.url !== linkUrl.trim()) {
      linkUrl = version.url;
      handleLinkUrlInput();
      void refreshPreview();
    }
  }

  /** The editor takes images for the text and marks those events as handled. */
  function takeFiles(e: DragEvent | ClipboardEvent) {
    isDropTarget = false;
    const data = e instanceof DragEvent ? e.dataTransfer : e.clipboardData;
    // Office programs copy a picture along with every text
    if (e.type === 'paste' && data?.types.includes('text/plain')) return;
    const files = [...(data?.files ?? [])].filter(
      (file) => !e.defaultPrevented || !file.type.startsWith('image/'),
    );
    if (files.length === 0 || !attachmentList) return;
    e.preventDefault();
    void attachmentList.add(files);
  }

  function handleFileDrag(e: DragEvent) {
    if (!attachmentList || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    isDropTarget = true;
  }

  /** Only fields that differ, so a save never writes back values that changed elsewhere. */
  function contentPatch(cleanTitle: string): UpdateEntryPayload {
    if (!base) return {};
    const patch: UpdateEntryPayload = {};
    if (cleanTitle !== base.title) patch.title = cleanTitle;
    if (description !== base.description) patch.description = description;
    if (dueDate !== (base.dueDate ?? '')) patch.dueDate = dueDate || null;
    if (isDone !== base.isDone) patch.isDone = isDone;
    if (labelIds.toSorted().join() !== base.labelIds.toSorted().join()) patch.labelIds = labelIds;
    const assignedBefore = new Set(base.assignees.map((p) => p.id));
    if (assignedBefore.symmetricDifference(new Set(assigneeIds)).size > 0) {
      patch.assigneeIds = assigneeIds;
    }
    if (base.type !== 'link') return patch;

    const cleanUrl = linkUrl.trim();
    const isCurrent = cleanUrl === metadataSourceUrl;
    const nextImage = isCurrent ? previewImage : null;
    const nextSite = isCurrent ? siteName : null;
    const nextEmbed = isCurrent ? embedUrl : deriveEmbedUrl(cleanUrl);
    if (cleanUrl !== base.url) patch.url = cleanUrl;
    if (nextImage !== (base.previewImage ?? null)) patch.previewImage = nextImage;
    if (nextSite !== (base.siteName ?? null)) patch.siteName = nextSite;
    if (nextEmbed !== (base.embedUrl ?? null)) patch.embedUrl = nextEmbed;
    return patch;
  }

  /** Drops the changes in this dialog and shows what is stored now. */
  async function loadLatest() {
    if (!entry) return;
    try {
      fillFrom(await apiRequest<EntrySummary>(`/api/entries/${encodeURIComponent(entry.id)}`));
      followColumn();
      initialSnapshot = makeSnapshot();
      error = '';
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_load_the_entry();
    }
  }

  async function handleArchive(archived: boolean) {
    if (!entry || !onArchive) return;
    error = '';
    try {
      await onArchive(entry, archived);
      closeImmediately();
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_change_the_archive();
    }
  }

  async function handleDuplicate() {
    if (!entry || !onDuplicate || saving) return;
    error = '';
    saving = true;
    try {
      await onDuplicate(entry);
      closeImmediately();
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_duplicate_the_entry();
    } finally {
      saving = false;
    }
  }

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    return save(false);
  }

  async function save(overwrite: boolean) {
    if (uploading) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      error = m.title_is_required();
      return;
    }
    saving = true;
    error = '';
    try {
      // First, because a comment can be sent again without a conflict if the rest fails.
      if (showComments) await commentList?.saveUnsaved();
      const patch = contentPatch(cleanTitle);
      if (entry && !isRoot && entry.id !== currentBoardId) {
        if (!isSameBoard) {
          if (
            selectedTargetBoard?.type === 'board' &&
            selectedTargetColumns.length > 0 &&
            targetColumnId
          ) {
            patch.columnId = targetColumnId;
            patch.position = targetPosition === 'bottom' ? 1_000_000 : 0;
          } else {
            patch.targetBoardId = targetBoardId;
            patch.position = targetPosition === 'bottom' ? 1_000_000 : 0;
          }
        } else if (
          selectedTargetBoard?.type === 'board' &&
          selectedTargetColumns.length > 0 &&
          targetColumnId &&
          !isSameColumn
        ) {
          patch.columnId = targetColumnId;
          patch.position = exactPositionCount > 0 ? Number(targetPosition) : 0;
        } else if (exactPositionCount > 0) {
          const parsedPos = Number(targetPosition);
          if (Number.isInteger(parsedPos) && parsedPos !== currentIndex) {
            patch.columnId = targetColumnId;
            patch.position = parsedPos;
          }
        }
      }
      // Otherwise, the server would decide by the column, whatever was chosen here
      if ((patch.columnId || patch.targetBoardId) && !isSameColumn) patch.isDone = isDone;
      if (Object.keys(patch).length > 0) {
        if (!overwrite && base) patch.expectedRevision = base.revision;
        await onSave(patch);
      }
      closeImmediately();
    } catch (err) {
      conflict = err instanceof ApiError && err.status === 409;
      error = err instanceof Error ? err.message : m.failed_to_save_changes();
    } finally {
      saving = false;
    }
  }
</script>

<!-- svelte-ignore a11y_autofocus -->
<dialog
  bind:this={dialogEl}
  aria-labelledby={headingId}
  onkeydown={handleDialogKeyDown}
  oncancel={handleDialogCancel}
  onclose={handleDialogClose}
  class={isWide ? 'dialog-wide' : ''}
  {...{ closedby: 'closerequest' } as Record<string, string>}
>
  {#if entry}
    <form
      onsubmit={handleSubmit}
      onpaste={takeFiles}
      ondragover={handleFileDrag}
      ondragleave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) isDropTarget = false;
      }}
      ondrop={takeFiles}
      class="flex flex-col {isDropTarget
        ? 'outline-2 -outline-offset-4 outline-[var(--accent)] outline-dashed'
        : ''}"
    >
      <div class="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
        <div class="flex items-center gap-2">
          {#if entry.type === 'collection'}
            <span
              title={m.collection()}
              class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
            >
              <LayoutGrid class="h-4 w-4" />
            </span>
          {:else if entry.type === 'board'}
            <span
              title={m.board()}
              class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
            >
              <Columns3 class="h-4 w-4" />
            </span>
          {:else if entry.type === 'link'}
            <span
              title={m.link()}
              class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
            >
              <Link2 class="h-4 w-4" />
            </span>
          {:else}
            <span
              title={m.card()}
              class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
            >
              <FileText class="h-4 w-4" />
            </span>
          {/if}
          <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">
            {isRoot
              ? m.edit_home()
              : entry.type === 'collection'
                ? m.edit_collection()
                : entry.type === 'board'
                  ? m.edit_board()
                  : entry.type === 'link'
                    ? m.edit_link_heading()
                    : m.edit_card()}
          </h1>
        </div>
        <button
          type="button"
          onclick={requestClose}
          aria-label={m.close_dialog()}
          title={m.close_dialog()}
          class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <div
        class={[
          'kanban-scroll max-h-[min(var(--safe-height)*0.7,var(--safe-height)-12.5rem)] space-y-4 overflow-y-auto px-6 py-5',
          isWide &&
            'lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[auto_1fr] lg:gap-x-6 lg:gap-y-4 lg:space-y-0',
        ]}
      >
        <div class="min-w-0 space-y-4">
          <!-- For links, the preview is next to the address and the title on large screens -->
          <div
            class={[
              'space-y-4',
              entry.type === 'link' &&
                'lg:grid lg:grid-cols-[minmax(0,1fr)_9rem] xl:grid-cols-[minmax(0,1fr)_12rem] lg:gap-4 lg:space-y-0',
            ]}
          >
            {#if entry.type === 'link'}
              <div>
                <label
                  for="entry-url"
                  class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {m.url()}
                </label>
                <div class="flex items-center gap-2">
                  <input
                    id="entry-url"
                    type="url"
                    bind:value={linkUrl}
                    oninput={handleLinkUrlInput}
                    required
                    placeholder="https://…"
                    class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onclick={refreshPreview}
                    disabled={fetching || !linkUrl.trim()}
                    title={m.refresh_metadata_fills_empty_fields_without_overwriting()}
                    class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {#if fetching}
                      <LoaderCircle class="h-3.5 w-3.5 animate-spin" />
                    {:else}
                      <RefreshCw class="h-3.5 w-3.5" />
                    {/if}
                    <span class="lg:max-xl:sr-only">{m.refresh()}</span>
                  </button>
                </div>
                {#if pendingPreviewText}
                  <div
                    role="status"
                    class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]/60 px-3 py-2 text-xs text-[var(--text-secondary)]"
                  >
                    <span>{m.metadata_refreshed_your_existing_title_and_description()}</span>
                    <button
                      type="button"
                      onclick={applyPendingPreviewText}
                      class="cursor-pointer font-semibold text-[var(--accent)] hover:underline"
                    >
                      {m.apply_fetched_text()}
                    </button>
                  </div>
                {/if}
              </div>

              <div
                class="aspect-video overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-muted)] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-end"
              >
                {#if previewImage && previewImage !== brokenImage}
                  <img
                    src={previewImage}
                    alt={title}
                    class="h-full w-full object-cover"
                    {@attach onImageError(() => (brokenImage = previewImage))}
                  />
                {:else}
                  <LinkFallbackPreview url={linkUrl} {siteName} />
                {/if}
              </div>
            {/if}

            <div>
              <label
                for="entry-title"
                class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
              >
                {m.title()}
              </label>
              <input
                id="entry-title"
                name="title"
                type="text"
                bind:value={title}
                required
                maxlength="200"
                autofocus
                placeholder={entry.type === 'board' ? m.board_title() : m.title()}
                class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label
              for="entry-description"
              class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {entry.type === 'card' ? m.description_markdown() : m.description()}
            </label>
            {#if entry.type === 'card'}
              <!-- Not before the text is there, which decides between reading and writing -->
              {#if base}
                <MarkdownEditor id="entry-description" bind:value={description} bind:uploading />
              {/if}
            {:else}
              <textarea
                id="entry-description"
                name="description"
                rows="4"
                bind:value={description}
                maxlength="10000"
                placeholder={m.add_details_or_notes()}
                class="w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
              ></textarea>
            {/if}
          </div>
        </div>
        <div
          class={[
            'min-w-0 space-y-4',
            isWide &&
              'lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:border-l lg:border-[var(--border)] lg:pl-6',
          ]}
        >
          <div>
            <label
              for="entry-due-date"
              class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {m.due_date()}
            </label>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <input
                id="entry-due-date"
                type="date"
                bind:value={dueDate}
                class="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
              />
              <label
                class="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)]"
              >
                <input
                  type="checkbox"
                  name="done"
                  bind:checked={isDone}
                  onchange={(e) => (chosenDone = e.currentTarget.checked)}
                  class="h-4 w-4 cursor-pointer accent-[var(--accent)]"
                />
                {m.is_done()}
              </label>
            </div>
          </div>
          <LabelPicker
            {labels}
            bind:selected={labelIds}
            ownerName={owner && personName(owner)}
            onLabelsChanged={() => invalidateAll()}
          />
          {#if !isRoot && base}
            <AssigneePicker
              boardId={isContainer ? entry.id : currentBoardId}
              assigned={base.assignees}
              bind:selected={assigneeIds}
            />
          {/if}

          {#if !isRoot && !entry.archivedAt && entry.id !== currentBoardId && moveTargets.length > 0 && (moveTargets.length > 1 || localColumns.length > 1 || (currentColumnId && (localColumns.find((c) => c.id === currentColumnId)?.itemCount ?? 0) > 1))}
            <div
              class="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]/30 p-3"
            >
              <div>
                <label
                  for="entry-location"
                  class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {m.board_location()}
                </label>
                <select
                  id="entry-location"
                  bind:value={targetBoardId}
                  onchange={handleTargetBoardChange}
                  class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
                >
                  {#each moveTargets as target (target.id)}
                    <option value={target.id}>
                      {target.label}{target.id === currentBoardId
                        ? ` ${m.current_in_brackets()}`
                        : ''}
                    </option>
                  {/each}
                </select>
              </div>

              {#if selectedTargetBoard?.type === 'board' && selectedTargetColumns.length > 0}
                <div>
                  <label
                    for="entry-column"
                    class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    {m.column()}
                  </label>
                  <select
                    id="entry-column"
                    bind:value={targetColumnId}
                    onchange={handleTargetColumnChange}
                    class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
                  >
                    {#each selectedTargetColumns as col (col.id)}
                      <option value={col.id}>
                        {col.title}{isSameBoard && col.id === currentColumnId
                          ? ` ${m.current_in_brackets()}`
                          : ''}
                      </option>
                    {/each}
                  </select>
                </div>
              {/if}

              <div>
                <label
                  for="entry-position"
                  class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {m.position()}
                </label>
                <select
                  id="entry-position"
                  bind:value={targetPosition}
                  aria-describedby={isSorted && isSameBoard ? 'entry-position-hint' : undefined}
                  class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
                >
                  {#if exactPositionCount > 0}
                    {#each Array.from({ length: exactPositionCount }, (_, i) => i) as idx (idx)}
                      <option value={String(idx)}>
                        {positionLabel(idx)}
                      </option>
                    {/each}
                  {:else}
                    <option value="top">{m.top_first_position()}</option>
                    <option value="bottom">{m.bottom_last_position()}</option>
                  {/if}
                </select>
                {#if isSorted && isSameBoard}
                  <p id="entry-position-hint" class="mt-1 text-xs text-[var(--text-secondary)]">
                    {m.this_board_is_sorted_the_position_applies()}
                  </p>
                {/if}
              </div>
            </div>
          {/if}

          {#if showComments && open && voting}
            <VoteList
              {entry}
              {voting}
              onChanged={(counts) => entry && onCountsChanged?.(entry.id, counts)}
            />
          {/if}
        </div>

        <div class="min-w-0 space-y-4 empty:hidden">
          {#if showComments && open}
            <AttachmentList
              bind:this={attachmentList}
              bind:uploading={attaching}
              entryId={entry.id}
              canWrite
              onCountChanged={(attachmentCount) =>
                entry && onCountsChanged?.(entry.id, { attachmentCount })}
            />
            <CommentList
              bind:this={commentList}
              bind:hasUnsaved={hasUnsavedComment}
              entryId={entry.id}
              canWrite
              onCountChanged={(commentCount) =>
                entry && onCountsChanged?.(entry.id, { commentCount })}
            />
          {/if}

          {#if open && base}
            {#key base.revision}
              <VersionList
                entryId={entry.id}
                current={base}
                canDelete={owner === null}
                onUse={applyVersion}
              />
            {/key}
          {/if}
        </div>
      </div>

      <!-- Outside of the part that scrolls, so nobody misses it -->
      {#if error}
        <div class="space-y-2 border-t border-[var(--border)] px-6 py-3">
          <p
            role="alert"
            class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {error}
          </p>
          {#if conflict}
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                onclick={loadLatest}
                class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
              >
                {m.discard_my_changes_and_reload()}
              </button>
              <button
                type="button"
                disabled={saving}
                onclick={() => save(true)}
                class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-50"
              >
                {m.save_my_changes_anyway()}
              </button>
            </div>
          {/if}
        </div>
      {/if}

      <div
        class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
      >
        {#if confirmingDiscard}
          <p class="text-sm font-medium text-[var(--text-primary)]">
            {m.discard_unsaved_changes()}
          </p>
          <div class="flex items-center gap-2">
            <button
              type="button"
              bind:this={keepEditingBtn}
              onclick={() => (confirmingDiscard = false)}
              class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
            >
              {m.keep_editing()}
            </button>
            <button
              type="button"
              onclick={closeImmediately}
              class="cursor-pointer rounded-lg bg-[var(--danger)] px-3.5 py-1.5 text-sm font-medium text-[var(--danger-text)] transition-colors hover:opacity-90"
            >
              {m.discard()}
            </button>
          </div>
        {:else}
          <div class="flex items-center gap-1">
            {#if !isRoot && onDelete}
              <button
                type="button"
                onclick={() => {
                  if (entry) {
                    closeImmediately();
                    onDelete(entry);
                  }
                }}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
                title={m.delete_type({ type: entry.type })}
              >
                <Trash2 class="h-4 w-4" />
                <span class="max-sm:sr-only">{m.delete()}</span>
              </button>
            {/if}
            {#if !isRoot && onArchive}
              <button
                type="button"
                disabled={isDirty}
                onclick={() => handleArchive(!isArchived)}
                title={isDirty
                  ? m.save_or_discard_your_changes_first()
                  : isArchived
                    ? m.restore_type_from_the_archive({ type: entry.type })
                    : m.archive_type({ type: entry.type })}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {#if isArchived}
                  <ArchiveRestore class="h-4 w-4" aria-hidden="true" />
                  <span class="max-sm:sr-only">{m.restore()}</span>
                {:else}
                  <Archive class="h-4 w-4" aria-hidden="true" />
                  <span class="max-sm:sr-only">{m.archive()}</span>
                {/if}
              </button>
            {/if}
            {#if !isRoot && !isArchived && onDuplicate}
              <button
                type="button"
                disabled={isDirty || saving || attaching}
                onclick={handleDuplicate}
                title={isDirty
                  ? m.save_or_discard_your_changes_first()
                  : m.add_a_copy_of_this_type({ type: entry.type })}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CopyPlus class="h-4 w-4" aria-hidden="true" />
                <span class="max-sm:sr-only">{m.duplicate()}</span>
              </button>
            {/if}
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              onclick={requestClose}
              class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
            >
              {m.cancel()}
            </button>
            <button
              type="submit"
              disabled={saving || uploading || attaching}
              class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {uploading || attaching ? m.uploading() : saving ? m.saving() : m.save()}
            </button>
          </div>
        {/if}
      </div>
    </form>
  {/if}
</dialog>
