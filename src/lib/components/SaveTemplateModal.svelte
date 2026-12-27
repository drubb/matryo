<script lang="ts">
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
      error = 'Template name is required';
      return;
    }
    saving = true;
    error = '';
    try {
      await onSave({ name: cleanName, description, includeEntries, isShared });
      dialogEl?.close();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save template';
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
          title="Save as template"
          class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <BookmarkPlus class="h-4 w-4" />
        </span>
        <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">
          Save Board as Template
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
      <div>
        <label
          for="template-name"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          Template name
        </label>
        <input
          id="template-name"
          type="text"
          bind:value={name}
          required
          maxlength="120"
          autofocus
          placeholder="e.g. Sprint Workflow"
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <div>
        <label
          for="template-description"
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          Description (optional)
        </label>
        <input
          id="template-description"
          type="text"
          bind:value={description}
          maxlength="1000"
          placeholder="When to use this template…"
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <div>
        <p class="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
          Columns included ({columnTitles.length})
        </p>
        {#if columnTitles.length > 0}
          <div class="flex flex-wrap gap-1.5">
            {#each columnTitles as title, i (i)}
              <span
                title="Column"
                class="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--bg-muted)] px-2 py-1 text-xs font-medium text-[var(--text-primary)]"
              >
                <Layers class="h-3 w-3 text-[var(--text-muted)]" />
                {title}
              </span>
            {/each}
          </div>
        {:else}
          <p class="text-xs text-[var(--text-muted)]">
            This board currently has no columns. Saving it creates an empty template.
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
            Include the {entryCount === 1 ? 'entry' : `${entryCount} entries`} on this board
          </label>
          <p id="template-entries-hint" class="mt-1 text-xs text-[var(--text-muted)]">
            With labels, images, files, and everything inside boards and collections. Tasks are
            unticked. Due dates, comments, people, and archived entries are left out.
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
            Make available to everyone
          </label>
          <p id="template-shared-hint" class="mt-1 text-xs text-[var(--text-muted)]">
            All users can see it and use it for their boards. The board itself stays as private as
            it is.
            {#if includeEntries}
              <strong class="font-semibold text-[var(--text-primary)]">
                This includes the entries: everyone can read their text and download their files.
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
        Cancel
      </button>
      <button
        type="submit"
        disabled={saving || !name.trim()}
        class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {saving ? 'Saving…' : 'Save Template'}
      </button>
    </div>
  </form>
</dialog>
