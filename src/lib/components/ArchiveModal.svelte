<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Archive, ArchiveRestore } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import type { ArchivedEntry } from '#lib/types.js';
  import EntryTypeIcon from './EntryTypeIcon.svelte';
  import Modal from './Modal.svelte';

  let {
    open,
    boardId,
    onRestore,
    onEdit,
    onClose,
  }: {
    open: boolean;
    boardId: string;
    /** Left out for people who can only view the board. */
    onRestore?: (entry: ArchivedEntry) => Promise<void>;
    onEdit: (entry: ArchivedEntry) => void;
    onClose: () => void;
  } = $props();

  let entries = $state.raw<ArchivedEntry[] | null>(null);
  let error = $state('');

  $effect(() => {
    if (!open) return;
    entries = null;
    error = '';
    apiRequest<{ entries: ArchivedEntry[] }>(
      `/api/boards/${encodeURIComponent(boardId)}/archive`,
    ).then(
      (res) => (entries = res.entries),
      (err: unknown) => {
        error = err instanceof Error ? err.message : m.failed_to_load_the_archive();
      },
    );
  });

  async function restore(entry: ArchivedEntry) {
    error = '';
    try {
      await onRestore?.(entry);
      entries = entries?.filter((e) => e.id !== entry.id) ?? null;
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_restore();
    }
  }
</script>

<Modal {open} title={m.archived_entries()} {onClose}>
  {#snippet icon()}<Archive class="h-4 w-4" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.6)] space-y-2 overflow-y-auto px-6 py-5"
  >
    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}
    {#if entries?.length === 0}
      <p class="py-6 text-center text-sm text-[var(--text-muted)]">
        {m.nothing_is_archived_on_this_board()}
      </p>
    {:else if entries}
      <ul class="space-y-2">
        {#each entries as entry (entry.id)}
          <li
            class="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2"
          >
            <EntryTypeIcon type={entry.type} />
            <button
              type="button"
              onclick={() => onEdit(entry)}
              title={m.open_title({ title: entry.title })}
              class="min-w-0 flex-1 basis-32 cursor-pointer truncate text-left text-sm font-medium text-[var(--text-primary)] hover:underline"
            >
              {entry.title}
            </button>
            {#if onRestore}<button
                type="button"
                onclick={() => restore(entry)}
                aria-label={m.restore_title({ title: entry.title })}
                class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <ArchiveRestore class="h-3 w-3" aria-hidden="true" />
                {m.restore()}
              </button>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</Modal>
