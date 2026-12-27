<script lang="ts">
  import { invalidate } from '$app/navigation';
  import { CheckCheck } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import EntryTypeIcon from '#lib/components/EntryTypeIcon.svelte';
  import { entryHref } from '#lib/hrefs.js';
  import { describeInboxItem } from '#lib/inbox-text.js';
  import { liveUpdates } from '#lib/live.js';
  import { formatTime, isoTime } from '#lib/time.js';
  import { toasts } from '#lib/toast.svelte.js';

  let { data } = $props();

  let hasUnread = $derived(data.items.some((item) => !item.isRead));

  $effect(() => liveUpdates.onInbox(() => void invalidate('matryo:inbox')));

  async function markAsRead(target: { ids: number[] } | { upTo: number }) {
    try {
      // The page is left at the same time when an item is opened
      await apiRequest('/api/inbox/read', {
        method: 'POST',
        body: JSON.stringify(target),
        keepalive: true,
      });
      liveUpdates.inboxChanged();
    } catch (err) {
      toasts.showError(err, 'Failed to mark this as read');
    }
  }
</script>

<div class="kanban-scroll h-full overflow-y-auto">
  <div class="mx-auto max-w-4xl px-5 pt-4 pb-10">
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0">
        <h1 class="text-xl font-bold tracking-tight text-[var(--text-primary)]">Inbox</h1>
        <p class="mt-0.5 text-sm text-[var(--text-secondary)]">
          What concerns you, from the last 90 days
        </p>
      </div>
      {#if data.items.length > 0}
        <!-- Stays in place when everything is read, so it keeps the focus -->
        <button
          type="button"
          aria-disabled={!hasUnread}
          onclick={() => hasUnread && markAsRead({ upTo: data.items[0].id })}
          class="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium {hasUnread
            ? 'cursor-pointer text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'
            : 'cursor-default text-[var(--text-muted)]'}"
        >
          <CheckCheck class="h-3.5 w-3.5" />
          Mark all as read
        </button>
      {/if}
    </div>

    {#if data.items.length > 0}
      <ul class="mt-6 space-y-2">
        {#each data.items as item (item.id)}
          {const read = () => {
            if (!item.isRead) void markAsRead({ ids: [item.id] });
          }}
          <li>
            <a
              href={entryHref(item.entry)}
              onclick={read}
              onauxclick={(e) => e.button === 1 && read()}
              class="flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:border-[var(--accent)] {item.isRead
                ? 'border-[var(--border)] bg-[var(--bg-app)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'}"
            >
              <span
                class="mt-1.5 h-2 w-2 shrink-0 rounded-full {item.isRead
                  ? ''
                  : 'bg-[var(--accent)]'}"
              ></span>
              <span class="min-w-0 flex-1">
                {#if !item.isRead}<span class="sr-only">{'New: '}</span>{/if}
                <span class="block text-sm wrap-anywhere text-[var(--text-secondary)]">
                  {describeInboxItem(item)}
                </span>
                <span class="mt-0.5 flex items-start gap-2">
                  <span class="mt-0.5 inline-flex"><EntryTypeIcon type={item.entry.type} /></span>
                  <span
                    class="min-w-0 text-sm wrap-anywhere text-[var(--text-primary)] {item.isRead
                      ? 'font-medium'
                      : 'font-semibold'}"
                  >
                    {item.entry.title}
                  </span>
                </span>
                <span class="mt-0.5 block text-xs wrap-anywhere text-[var(--text-secondary)]">
                  <time datetime={isoTime(item.createdAt)}>
                    {formatTime(item.createdAt)}
                  </time>{item.location ? ` · ${item.location}` : ''}{item.isArchived
                    ? ' · Archived'
                    : ''}
                </span>
              </span>
            </a>
          </li>
        {/each}
      </ul>
      {#if data.next}
        <a
          href="?show={data.next}"
          data-sveltekit-noscroll
          data-sveltekit-keepfocus
          class="mt-4 block rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-center text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          Show earlier items
        </a>
      {/if}
    {:else}
      <p
        class="mt-6 rounded-lg border border-dashed border-[var(--border)] px-4 py-8 text-center text-sm text-[var(--text-secondary)]"
      >
        Nothing here yet. You find out here when something is due, and when somebody assigns you,
        comments on your entries, or shares a board with you.
      </p>
    {/if}
  </div>
</div>
