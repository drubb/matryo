<script lang="ts">
  import { Columns3, Layers, LayoutGrid, X } from '@lucide/svelte';
  import type { BoardTemplate } from '#lib/types.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';
  import TemplateOptions from './TemplateOptions.svelte';

  let {
    open = false,
    sourceType = 'board',
    title = '',
    entryCount = 0,
    columnCount = 0,
    templates = [],
    onConvert,
    onClose,
  }: {
    open: boolean;
    sourceType: 'board' | 'collection';
    title: string;
    entryCount: number;
    columnCount: number;
    templates: BoardTemplate[];
    onConvert: (payload: {
      targetType: 'board' | 'collection';
      templateId?: string | null;
    }) => Promise<void>;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let targetType = $derived<'board' | 'collection'>(
    sourceType === 'board' ? 'collection' : 'board',
  );
  let selectedTemplateId = $state<string>('');
  let converting = $state(false);
  let error = $state('');
  const headingId = `convert-modal-title-${Math.random().toString(36).slice(2, 9)}`;

  let selectedTemplate = $derived(templates.find((t) => t.id === selectedTemplateId) ?? null);
  let needsNonEmptyTemplate = $derived(targetType === 'board' && entryCount > 0);

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => {
      if (el.open) el.close();
    });
  });

  let wasOpen = false;

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    if (open) {
      if (!wasOpen) {
        wasOpen = true;
        error = '';
        converting = false;
        if (targetType === 'board') {
          const preferred = templates.find((t) => t.columns.length > 0) ?? templates[0] ?? null;
          selectedTemplateId = preferred?.id ?? '';
        }
      }
      if (!el.open) el.showModal();
    } else {
      wasOpen = false;
      if (el.open) el.close();
    }
  });

  function handleDialogClose() {
    if (dialogEl) dialogEl.returnValue = '';
    onClose();
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (converting) return;

    if (targetType === 'board' && needsNonEmptyTemplate) {
      if (!selectedTemplate || selectedTemplate.columns.length === 0) {
        error = 'Choose a template with at least one column to hold existing entries.';
        return;
      }
    }

    converting = true;
    error = '';
    try {
      await onConvert({
        targetType,
        ...(targetType === 'board' ? { templateId: selectedTemplateId || null } : {}),
      });
      dialogEl?.close();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Conversion failed';
    } finally {
      converting = false;
    }
  }
</script>

<!-- svelte-ignore a11y_autofocus -->
<dialog
  bind:this={dialogEl}
  aria-labelledby={headingId}
  onclose={handleDialogClose}
  {...{ closedby: 'any' } as Record<string, string>}
>
  <form onsubmit={handleSubmit} class="flex flex-col">
    <div class="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
      <div class="flex items-center gap-2">
        <span
          title={targetType === 'collection' ? 'Collection' : 'Board'}
          class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          {#if targetType === 'collection'}
            <LayoutGrid class="h-4 w-4" />
          {:else}
            <Columns3 class="h-4 w-4" />
          {/if}
        </span>
        <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">
          {targetType === 'collection'
            ? 'Convert Board to Collection'
            : 'Convert Collection to Board'}
        </h1>
      </div>
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        aria-label="Close dialog"
        title="Close dialog"
        class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div class="space-y-4 px-6 py-5">
      {#if targetType === 'collection'}
        <p class="text-sm leading-relaxed text-[var(--text-secondary)]">
          Convert <strong class="text-[var(--text-primary)]">{title}</strong> into a columnless grid
          collection. All {entryCount}
          {entryCount === 1 ? 'entry' : 'entries'} across its
          {columnCount}
          {columnCount === 1 ? 'column' : 'columns'} will be kept in order, and the column structure will
          be removed.
        </p>
      {:else}
        <p class="text-sm leading-relaxed text-[var(--text-secondary)]">
          Convert <strong class="text-[var(--text-primary)]">{title}</strong> into a Kanban board.
          Choose a template below — any existing entries ({entryCount}) will be placed into the
          first column.
        </p>

        <div>
          <label
            for="convert-template"
            class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Board template
          </label>
          <select
            id="convert-template"
            bind:value={selectedTemplateId}
            autofocus
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
          >
            {#if !needsNonEmptyTemplate}
              <option value="">Empty board (no columns)</option>
            {/if}
            <TemplateOptions {templates} needsColumns={needsNonEmptyTemplate} columnsOnly />
          </select>

          {#if selectedTemplate && selectedTemplate.entryCount > 0}
            <p class="mt-1.5 text-xs text-[var(--text-secondary)]">
              Only the columns of this template are used, not its entries.
            </p>
          {/if}
          {#if selectedTemplate && selectedTemplate.columns.length > 0}
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              {#each selectedTemplate.columns as colTitle, idx (idx)}
                <span
                  title="Column"
                  class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium {idx ===
                    0 && entryCount > 0
                    ? 'border-[var(--accent)]/60 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--bg-muted)] text-[var(--text-secondary)]'}"
                >
                  <Layers class="h-3 w-3 opacity-75" />
                  {colTitle}
                  {#if idx === 0 && entryCount > 0}
                    <span class="opacity-80">← {entryCount}</span>
                  {/if}
                </span>
              {/each}
            </div>
          {/if}

          {#if needsNonEmptyTemplate && !templates.some((t) => t.columns.length > 0)}
            <p class="mt-2 text-xs text-[var(--danger)]">
              No templates with columns exist yet. Save a board as a template first, or empty this
              collection.
            </p>
          {/if}
        </div>
      {/if}

      {#if error}
        <p
          role="alert"
          class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
        >
          {error}
        </p>
      {/if}
    </div>

    <div
      class="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
    >
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={converting ||
          (targetType === 'board' &&
            needsNonEmptyTemplate &&
            (!selectedTemplate || selectedTemplate.columns.length === 0))}
        class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {converting
          ? 'Converting…'
          : targetType === 'collection'
            ? 'Convert to Collection'
            : 'Convert to Board'}
      </button>
    </div>
  </form>
</dialog>
