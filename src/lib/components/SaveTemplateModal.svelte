<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { BookmarkPlus, Layers, X } from '@lucide/svelte';
  import { attachLightDismissFallback } from '#lib/dialog.js';

  let {
    open = false,
    boardTitle = '',
    columnTitles = [],
    entryCount,
    canShare,
    onSave,
    onClose,
  }: {
    open: boolean;
    boardTitle: string;
    columnTitles: string[];
    /** Number of entries directly on the board. */
    entryCount: number;
    /** Whether there is anyone to offer the template to. */
    canShare: boolean;
    onSave: (payload: {
      name: string;
      description: string;
      includeEntries: boolean;
      isShared: boolean;
    }) => Promise<void>;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let name = $state('');
  let description = $state('');
  let includeEntries = $state(false);
  let isShared = $state(false);
  let saving = $state(false);
  let error = $state('');
  const headingId = `save-template-title-${Math.random().toString(36).slice(2, 9)}`;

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
        name = boardTitle;
        description = '';
        includeEntries = false;
        isShared = false;
        error = '';
        saving = false;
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
    const cleanName = name.trim();
    if (!cleanName) {
      error = m.template_name_is_required();
      return;
    }
    saving = true;
    error = '';
    try {
      await onSave({ name: cleanName, description, includeEntries, isShared });
      dialogEl?.close();
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_save_template();
    } finally {
      saving = false;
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
          title={m.save_as_template()}
          class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <BookmarkPlus class="h-4 w-4" />
        </span>
        <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">
          {m.save_board_as_template_heading()}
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

    <div class="space-y-4 px-6 py-5">
      <div>
        <label
          for="template-name"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          {m.template_name()}
        </label>
        <input
          id="template-name"
          type="text"
          bind:value={name}
          required
          maxlength="120"
          autofocus
          placeholder={m.e_g_sprint_workflow()}
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <div>
        <label
          for="template-description"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          {m.description_optional()}
        </label>
        <input
          id="template-description"
          type="text"
          bind:value={description}
          maxlength="1000"
          placeholder={m.when_to_use_this_template()}
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <div>
        <p class="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
          {m.columns_included_count({ count: columnTitles.length })}
        </p>
        {#if columnTitles.length > 0}
          <div class="flex flex-wrap gap-1.5">
            {#each columnTitles as title, i (i)}
              <span
                title={m.column()}
                class="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-muted)] px-2 py-1 text-xs font-medium text-[var(--text-primary)]"
              >
                <Layers class="h-3 w-3 text-[var(--text-muted)]" />
                {title}
              </span>
            {/each}
          </div>
        {:else}
          <p class="text-xs text-[var(--text-muted)]">
            {m.this_board_currently_has_no_columns_saving()}
          </p>
        {/if}
      </div>

      {#if entryCount > 0}
        <div>
          <label
            class="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)]"
          >
            <input
              type="checkbox"
              bind:checked={includeEntries}
              aria-describedby="template-entries-hint"
              class="h-3.5 w-3.5 rounded border-[var(--border)]"
            />
            {m.include_the_entries_on_this_board({ count: entryCount })}
          </label>
          <p id="template-entries-hint" class="mt-1 text-xs text-[var(--text-muted)]">
            {m.with_labels_images_files_and_everything_inside()}
          </p>
        </div>
      {/if}

      {#if canShare}
        <div>
          <label
            class="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)]"
          >
            <input
              type="checkbox"
              bind:checked={isShared}
              aria-describedby="template-shared-hint"
              class="h-3.5 w-3.5 rounded border-[var(--border)]"
            />
            {m.make_available_to_everyone()}
          </label>
          <p id="template-shared-hint" class="mt-1 text-xs text-[var(--text-muted)]">
            {m.all_users_can_see_it_and_use()}
            {#if includeEntries}
              <strong class="font-semibold text-[var(--text-primary)]">
                {m.this_includes_the_entries_everyone_can_read()}
              </strong>
            {/if}
          </p>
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
        {m.cancel()}
      </button>
      <button
        type="submit"
        disabled={saving || !name.trim()}
        class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {saving ? m.saving() : m.save_template()}
      </button>
    </div>
  </form>
</dialog>
