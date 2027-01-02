<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { Layers, LayoutTemplate, Pencil, Plus, Trash2, Users, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { BoardTemplate, BoardTemplateDetail } from '#lib/types.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';
  import { personName } from '#lib/people.js';
  import TemplateEditor from './TemplateEditor.svelte';

  let {
    open = false,
    templates = [],
    canShare,
    isAdmin,
    onShare,
    onDelete,
    onClose,
  }: {
    open: boolean;
    templates: BoardTemplate[];
    /** Whether there is anyone to offer templates to. */
    canShare: boolean;
    /** Admins can delete templates that others offer to everyone. */
    isAdmin: boolean;
    onShare: (template: BoardTemplate, isShared: boolean) => Promise<void>;
    onDelete: (template: BoardTemplate) => Promise<void>;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let confirmingDeleteId = $state<string | null>(null);
  let deletingId = $state<string | null>(null);
  /** The open editor. It has no template while a new one is created. */
  let editor = $state<{ template: BoardTemplateDetail | null } | null>(null);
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

  async function handleEdit(tpl: BoardTemplate) {
    try {
      const url = `/api/templates/${encodeURIComponent(tpl.id)}`;
      editor = { template: await apiRequest<BoardTemplateDetail>(url) };
    } catch (err) {
      toasts.showError(err, m.failed_to_load());
    }
  }

  async function handleShare(tpl: BoardTemplate, input: HTMLInputElement) {
    try {
      await onShare(tpl, input.checked);
    } finally {
      // Shows what is saved, also if the change failed
      input.checked = templates.find((t) => t.id === tpl.id)?.isShared ?? false;
    }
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
          title={m.board_templates()}
          class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <LayoutTemplate class="h-4 w-4" />
        </span>
        <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">
          {m.board_templates_heading()}
        </h1>
      </div>
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        aria-label={m.close_dialog()}
        title={m.close_dialog()}
        class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div
      class="kanban-scroll max-h-[calc(var(--safe-height)*0.6)] space-y-2.5 overflow-y-auto px-6 py-5"
    >
      {#if templates.length === 0}
        <p class="py-6 text-center text-sm text-[var(--text-muted)]">
          <ParaglideMessage message={m.no_templates_saved_yet_open_any_board} inputs={{}}>
            {#snippet strong({ children })}<strong>
                {@render children?.()}
              </strong>{/snippet}{#snippet strong2({ children })}<strong>
                {@render children?.()}
              </strong>{/snippet}
          </ParaglideMessage>
        </p>
      {:else}
        {#each templates as tpl (tpl.id)}
          <div class="rounded-xl border border-[var(--border)] bg-[var(--bg-app)] p-3.5">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <p
                  class="truncate text-sm font-semibold text-[var(--text-primary)]"
                  title={tpl.name}
                >
                  {tpl.name}
                </p>
                {#if tpl.description}
                  <p class="mt-0.5 text-xs text-[var(--text-secondary)]">{tpl.description}</p>
                {/if}
                <div class="mt-2 flex flex-wrap gap-1.5">
                  {#if tpl.columns.length > 0}
                    {#each tpl.columns as colTitle, idx (idx)}
                      <span
                        title={m.column()}
                        class="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]"
                      >
                        <Layers class="h-3 w-3 opacity-70" />
                        {colTitle}
                      </span>
                    {/each}
                  {:else}
                    <span class="text-xs text-[var(--text-muted)] italic">
                      {m.empty_0_columns()}
                    </span>
                  {/if}
                </div>
                {#if tpl.entryCount > 0}
                  <p class="mt-2 text-xs text-[var(--text-secondary)]">
                    {m.contains_count_entries({ count: tpl.entryCount })}
                  </p>
                {/if}
                {#if tpl.owner}
                  <p class="mt-2 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <Users class="h-3.5 w-3.5 shrink-0" />
                    {m.made_available_by_person({ person: personName(tpl.owner) })}
                  </p>
                {:else if canShare || tpl.isShared}
                  <label
                    class="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]"
                  >
                    <input
                      type="checkbox"
                      checked={tpl.isShared}
                      aria-describedby={tpl.entryCount > 0 ? `template-hint-${tpl.id}` : undefined}
                      onchange={(e) => handleShare(tpl, e.currentTarget)}
                      class="h-3.5 w-3.5 rounded border-[var(--border)]"
                    />
                    {m.available_to_everyone()}<span class="sr-only">: {tpl.name}</span>
                  </label>
                  {#if tpl.entryCount > 0}
                    <p
                      id={`template-hint-${tpl.id}`}
                      class="mt-1 text-xs text-[var(--text-secondary)]"
                    >
                      {tpl.isShared
                        ? m.everyone_can_read_its_entries_and_download()
                        : m.if_you_tick_this_everyone_can_read()}
                    </p>
                  {/if}
                {/if}
              </div>
              {#if !tpl.owner}
                <button
                  type="button"
                  onclick={() => handleEdit(tpl)}
                  aria-label={m.edit_template_name({ name: tpl.name })}
                  title={m.edit_template()}
                  class="-mr-2 shrink-0 cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                >
                  <Pencil class="h-4 w-4" />
                </button>
              {/if}
              {#if confirmingDeleteId !== tpl.id && (!tpl.owner || isAdmin)}
                <button
                  type="button"
                  disabled={deletingId === tpl.id}
                  onclick={() => (confirmingDeleteId = tpl.id)}
                  aria-label={m.delete_template_name({ name: tpl.name })}
                  title={m.delete_template()}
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
                  {tpl.owner
                    ? m.delete_template_by_person_question({
                        name: tpl.name,
                        person: personName(tpl.owner),
                      })
                    : tpl.isShared
                      ? m.delete_template_for_everyone_question({ name: tpl.name })
                      : m.delete_template_question({ name: tpl.name })}
                </p>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={deletingId === tpl.id}
                    onclick={() => (confirmingDeleteId = null)}
                    class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-50"
                  >
                    {m.cancel()}
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === tpl.id}
                    onclick={() => handleDelete(tpl)}
                    class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1 text-xs font-medium text-[var(--danger-text)] transition-colors hover:opacity-90 disabled:opacity-50"
                  >
                    {deletingId === tpl.id ? m.deleting() : m.delete()}
                  </button>
                </div>
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>

    <div
      class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
    >
      <button
        type="button"
        onclick={() => (editor = { template: null })}
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)]"
      >
        <Plus class="h-4 w-4" />
        {m.new_template()}
      </button>
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        class="ml-auto cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
      >
        {m.done()}
      </button>
    </div>
  </div>
</dialog>

<!-- Outside of the other dialog, which would take clicks in this one for clicks next to it -->
{#if editor}
  <TemplateEditor template={editor.template} {canShare} onClose={() => (editor = null)} />
{/if}
