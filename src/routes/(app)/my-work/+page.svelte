<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { onMount } from 'svelte';
  import { entryHref } from '#lib/hrefs.js';
  import { toIsoDate } from '#lib/due-date.js';
  import { groupWork, readSharedWork, storeSharedWork, type SharedWork } from '#lib/my-work.js';
  import EntryMeta from '#lib/components/EntryMeta.svelte';
  import EntryTypeIcon from '#lib/components/EntryTypeIcon.svelte';

  let { data } = $props();

  /** Set in the browser only, since the server may be in another time zone. */
  let now = $state.raw<Date | null>(null);
  let sharedWork = $state<SharedWork>('all');

  let groups = $derived(now ? groupWork(data.work, sharedWork, now) : []);
  let hasSharedWork = $derived(data.work.some((item) => item.isShared));

  onMount(() => {
    sharedWork = readSharedWork();
    now = new Date();
    // Pages stay open overnight, so look for a new day.
    const updateDay = () => {
      const current = new Date();
      if (!now || toIsoDate(current) !== toIsoDate(now)) now = current;
    };
    const timer = setInterval(updateDay, 60_000);
    document.addEventListener('visibilitychange', updateDay);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', updateDay);
    };
  });
</script>

<div class="kanban-scroll h-full overflow-y-auto">
  <div class="mx-auto max-w-4xl px-5 pt-4 pb-10">
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0">
        <h1 class="text-xl font-bold tracking-tight text-[var(--text-primary)]">{m.my_work()}</h1>
        <p class="mt-0.5 text-sm text-[var(--text-secondary)]">
          {m.due_dates_from_all_boards_and_what()}
        </p>
      </div>
      {#if now && hasSharedWork}
        <label class="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          {m.shared_boards()}
          <select
            bind:value={sharedWork}
            onchange={() => storeSharedWork(sharedWork)}
            class="rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)]"
          >
            <option value="all">{m.all_entries()}</option>
            <option value="assigned">{m.only_assigned_to_me()}</option>
          </select>
        </label>
      {/if}
    </div>

    {#if !now}
      <p class="mt-6 text-sm text-[var(--text-muted)]">{m.loading()}</p>
    {:else}
      {#each groups as group (group.id)}
        <section aria-labelledby="work-{group.id}" class="mt-6">
          <h2
            id="work-{group.id}"
            class="flex items-center gap-2 text-sm font-semibold {group.id === 'overdue'
              ? 'text-[var(--danger)]'
              : 'text-[var(--text-primary)]'}"
          >
            {group.title}
            <span class="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
              {group.items.length}
            </span>
          </h2>
          <ul class="mt-2 space-y-2">
            {#each group.items as item (item.id)}
              {const location = $derived(item.location ?? (item.isShared ? 'Shared with me' : ''))}
              <li>
                <a
                  href={entryHref(item)}
                  class="block rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2.5 transition-colors hover:border-[var(--accent)]"
                >
                  <span class="flex items-start gap-2">
                    <span class="mt-0.5 inline-flex">
                      <EntryTypeIcon type={item.type} isHome={item.id === 'root'} />
                    </span>
                    <span
                      class="min-w-0 text-sm font-medium break-words text-[var(--text-primary)]"
                    >
                      {item.title}
                    </span>
                  </span>
                  {#if location}
                    <span
                      title={location}
                      class="mt-0.5 block truncate pl-5.5 text-xs text-[var(--text-secondary)]"
                    >
                      {location}
                    </span>
                  {/if}
                  <div class="pl-5.5">
                    <EntryMeta
                      entry={{ ...item, labelIds: item.labels.map((l) => l.id) }}
                      labels={item.labels}
                      {now}
                    />
                  </div>
                </a>
              </li>
            {/each}
          </ul>
        </section>
      {:else}
        <p
          class="mt-6 rounded-lg border border-dashed border-[var(--border)] px-4 py-8 text-center text-sm text-[var(--text-secondary)]"
        >
          {data.work.length > 0
            ? m.the_only_entries_are_on_shared_boards()
            : m.nothing_is_due_and_nothing_is_assigned()}
        </p>
      {/each}
    {/if}
  </div>
</div>
