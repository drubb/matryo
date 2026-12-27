<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { History } from '@lucide/svelte';
  import { describeActivity } from '#lib/activity-text.js';
  import { apiRequest } from '#lib/api.js';
  import { boardHref } from '#lib/hrefs.js';
  import { formatTime, isoTime } from '#lib/time.js';
  import type { ActivityItem } from '#lib/types.js';
  import Modal from './Modal.svelte';

  let { open, boardId, onClose }: { open: boolean; boardId: string; onClose: () => void } =
    $props();

  let items = $state.raw<ActivityItem[] | null>(null);
  let rows = $derived(items?.map((item) => ({ item, text: describeActivity(item) })) ?? null);
  let hasMore = $state(false);
  let busy = $state(false);
  let error = $state('');

  async function load(before?: number) {
    busy = true;
    error = '';
    try {
      const query = before ? `?before=${before}` : '';
      const res = await apiRequest<{ items: ActivityItem[]; hasMore: boolean }>(
        `/api/boards/${encodeURIComponent(boardId)}/activity${query}`,
      );
      items = before ? [...(items ?? []), ...res.items] : res.items;
      hasMore = res.hasMore;
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_load_the_activity();
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    if (!open) return;
    items = null;
    hasMore = false;
    void load();
  });
</script>

<Modal {open} title={m.activity()} {onClose}>
  {#snippet icon()}<History class="h-4 w-4" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.6)] space-y-3 overflow-y-auto px-6 py-5"
  >
    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}
    {#if rows?.length === 0}
      <p class="py-6 text-center text-sm text-[var(--text-muted)]">
        {m.nothing_has_happened_here_since_the_board()}
      </p>
    {:else if rows}
      <ol class="space-y-3">
        {#each rows as { item, text } (item.id)}
          <li class="text-sm leading-relaxed wrap-anywhere text-[var(--text-primary)]">
            <span class="font-semibold">{item.person}</span>
            {text.before}
            {#if item.entryId}
              <a
                href={`${boardHref(item.boardId)}#entry-${item.entryId}`}
                onclick={onClose}
                class="font-medium text-[var(--accent)] underline underline-offset-2"
              >
                {item.title}
              </a>
            {:else}
              {m.title_in_quotes({ title: item.title })}
            {/if}
            {text.after}
            <p class="text-xs text-[var(--text-secondary)]">
              <time datetime={isoTime(item.createdAt)}>
                {formatTime(item.createdAt)}
              </time>{item.board ? ` · ${item.board}` : ''}
            </p>
          </li>
        {/each}
      </ol>
      {#if hasMore}
        <button
          type="button"
          disabled={busy}
          onclick={() => load(items?.at(-1)?.id)}
          class="w-full cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-50"
        >
          {m.show_earlier_activity()}
        </button>
      {/if}
    {/if}
  </div>
</Modal>
