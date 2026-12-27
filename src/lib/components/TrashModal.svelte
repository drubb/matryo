<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { getFormatLocale } from '#lib/format-locale.js';
  import { invalidateAll } from '$app/navigation';
  import { Trash2, Undo2 } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import type { TrashItem } from '#lib/types.js';
  import EntryTypeIcon from './EntryTypeIcon.svelte';
  import Modal from './Modal.svelte';

  let { open, onClose }: { open: boolean; onClose: () => void } = $props();

  let items = $state.raw<TrashItem[] | null>(null);
  let error = $state('');
  let busy = $state(false);
  let confirming = $state<string | null>(null);

  async function load() {
    items = (await apiRequest<{ items: TrashItem[] }>('/api/trash')).items;
  }

  $effect(() => {
    if (!open) return;
    items = null;
    error = '';
    confirming = null;
    load().catch((err: unknown) => {
      error = err instanceof Error ? err.message : m.failed_to_load_the_trash();
    });
  });

  async function run(path: string, method: 'POST' | 'DELETE') {
    if (busy) return;
    busy = true;
    error = '';
    confirming = null;
    try {
      await apiRequest(path, { method });
    } catch (err) {
      error = err instanceof Error ? err.message : m.that_did_not_work();
    }
    await Promise.all([load().catch(() => {}), invalidateAll()]);
    busy = false;
  }

  function formatDeleted(value: string): string {
    return new Date(`${value.replace(' ', 'T')}Z`).toLocaleDateString(getFormatLocale(), {
      month: 'short',
      day: 'numeric',
    });
  }
</script>

<Modal {open} title={m.trash()} {onClose}>
  {#snippet icon()}<Trash2 class="h-4 w-4" aria-hidden="true" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.6)] space-y-2 overflow-y-auto px-6 py-5"
  >
    <p class="text-xs text-[var(--text-secondary)]">
      {m.deleted_items_stay_here_for_30_days()}
    </p>
    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}
    {#if items?.length === 0}
      <p class="py-6 text-center text-sm text-[var(--text-muted)]">{m.the_trash_is_empty()}</p>
    {:else if items}
      <ul class="space-y-2">
        {#each items as item (item.id)}
          <li
            class="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2"
          >
            <EntryTypeIcon type={item.type} />
            <div class="min-w-0 flex-1 basis-32">
              <p class="truncate text-sm font-medium text-[var(--text-primary)]" title={item.title}>
                {item.title}
              </p>
              <p class="truncate text-xs text-[var(--text-muted)]" title={item.location}>
                {item.deletedBy
                  ? m.day_by_person({ day: formatDeleted(item.deletedAt), person: item.deletedBy })
                  : formatDeleted(item.deletedAt)} · {item.location}
                {#if item.itemCount > 0}
                  · {m.count_items_inside({ count: item.itemCount })}
                {/if}
              </p>
            </div>
            {#if confirming === item.id}
              <button
                type="button"
                disabled={busy}
                onclick={() => run(`/api/trash/${item.id}`, 'DELETE')}
                class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
              >
                {m.delete_for_good()}
              </button>
            {:else}
              <button
                type="button"
                disabled={busy}
                onclick={() => run(`/api/trash/${item.id}/restore`, 'POST')}
                aria-label={m.restore_title({ title: item.title })}
                class="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                <Undo2 class="h-3 w-3" aria-hidden="true" />
                {m.restore()}
              </button>
              <button
                type="button"
                disabled={busy}
                onclick={() => (confirming = item.id)}
                aria-label={m.delete_title_for_good({ title: item.title })}
                title={m.delete_for_good()}
                class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            {/if}
          </li>
        {/each}
      </ul>
      <div class="flex justify-end pt-1">
        {#if confirming === 'all'}
          <button
            type="button"
            disabled={busy}
            onclick={() => run('/api/trash', 'DELETE')}
            class="cursor-pointer rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
          >
            {m.delete_all_count_for_good({ count: items.length })}
          </button>
        {:else}
          <button
            type="button"
            disabled={busy}
            onclick={() => (confirming = 'all')}
            class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)] disabled:opacity-50"
          >
            {m.empty_trash()}
          </button>
        {/if}
      </div>
    {/if}
  </div>
</Modal>
