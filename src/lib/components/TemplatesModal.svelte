<script lang="ts">
  import { Layers, LayoutTemplate, Trash2, X } from '@lucide/svelte';
  import type { BoardTemplate } from '#lib/types.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';

  let {
    open = false,
    templates = [],
    onDelete,
    onClose,
  }: {
    open: boolean;
    templates: BoardTemplate[];
    onDelete: (template: BoardTemplate) => Promise<void>;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let confirmingDeleteId = $state<string | null>(null);
  let deletingId = $state<string | null>(null);
  let wasOpen = false;
  const headingId = `templates-modal-title-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => {
      if (el.open) el.close();
    });
  });

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    if (open) {
      if (!wasOpen) {
        wasOpen = true;
        confirmingDeleteId = null;
        deletingId = null;
      }
      if (!el.open) el.showModal();
    } else {
      wasOpen = false;
      confirmingDeleteId = null;
      if (el.open) el.close();
    }
  });

  function handleDialogClose() {
    if (dialogEl) dialogEl.returnValue = '';
    confirmingDeleteId = null;
    onClose();
  }

  async function handleDelete(tpl: BoardTemplate) {
    deletingId = tpl.id;
    try {
      await onDelete(tpl);
      confirmingDeleteId = null;
    } finally {
      deletingId = null;
    }
  }
</script>

<dialog
  bind:this={dialogEl}
  aria-labelledby={headingId}
  onclose={handleDialogClose}
  {...{ closedby: 'any' } as Record<string, string>}
>
  <div class="flex flex-col">
    <div class="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
      <div class="flex items-center gap-2">
        <span
          title="Board templates"
          class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <LayoutTemplate class="h-4 w-4" />
        </span>
        <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">
          Board Templates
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

    <div class="kanban-scroll max-h-[60vh] space-y-2.5 overflow-y-auto px-6 py-5">
      {#if templates.length === 0}
        <p class="py-6 text-center text-sm text-[var(--text-muted)]">
          No templates saved yet. Open any board and click <strong>Save as template</strong> to store
          its column structure.
        </p>
      {:else}
        {#each templates as tpl (tpl.id)}
          <div class="rounded-xl border border-[var(--border)] bg-[var(--bg-app)] p-3.5">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-semibold text-[var(--text-primary)]">{tpl.name}</p>
                {#if tpl.description}
                  <p class="mt-0.5 text-xs text-[var(--text-secondary)]">{tpl.description}</p>
                {/if}
                <div class="mt-2 flex flex-wrap gap-1.5">
                  {#if tpl.columns.length > 0}
                    {#each tpl.columns as colTitle, idx (idx)}
                      <span
                        title="Column"
                        class="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]"
                      >
                        <Layers class="h-3 w-3 opacity-70" />
                        {colTitle}
                      </span>
                    {/each}
                  {:else}
                    <span class="text-xs text-[var(--text-muted)] italic">Empty (0 columns)</span>
                  {/if}
                </div>
              </div>
              {#if confirmingDeleteId !== tpl.id}
                <button
                  type="button"
                  disabled={deletingId === tpl.id}
                  onclick={() => (confirmingDeleteId = tpl.id)}
                  aria-label={`Delete template ${tpl.name}`}
                  title="Delete template"
                  class="shrink-0 cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
                >
                  <Trash2 class="h-4 w-4" />
                </button>
              {/if}
            </div>
            {#if confirmingDeleteId === tpl.id}
              <div
                class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5"
              >
                <p class="text-xs font-medium text-[var(--text-primary)]">
                  Delete template “{tpl.name}”? Existing boards are not affected.
                </p>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={deletingId === tpl.id}
                    onclick={() => (confirmingDeleteId = null)}
                    class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === tpl.id}
                    onclick={() => handleDelete(tpl)}
                    class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1 text-xs font-medium text-white transition-colors hover:opacity-90 disabled:opacity-50"
                  >
                    {deletingId === tpl.id ? 'Deleting…' : 'Delete'}
                  </button>
                </div>
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>

    <div
      class="flex items-center justify-end border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
    >
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
      >
        Done
      </button>
    </div>
  </div>
</dialog>
