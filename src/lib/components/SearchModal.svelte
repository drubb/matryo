<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { untrack } from 'svelte';
  import { CircleCheck, Search } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { entryHref } from '#lib/hrefs.js';
  import { STATUS_FILTERS, wantedStatus, type StatusFilter } from '#lib/done.js';
  import { DUE_FILTERS, dueFilterRange, formatDueDate, type DueFilter } from '#lib/due-date.js';
  import type { EntryType, Label, SearchResult } from '#lib/types.js';
  import EntryTypeIcon from './EntryTypeIcon.svelte';
  import LabelChip from './LabelChip.svelte';
  import Modal from './Modal.svelte';

  let {
    open,
    initialQuery,
    onClose,
  }: {
    open: boolean;
    /** What is in the search field of the sidebar. */
    initialQuery: string;
    onClose: () => void;
  } = $props();

  const LIMIT = 50;
  const TYPES: Array<{ value: EntryType; label: string }> = [
    { value: 'card', label: m.cards() },
    { value: 'link', label: m.links() },
    { value: 'board', label: m.boards() },
    { value: 'collection', label: m.collections() },
  ];

  let query = $state('');
  let type = $state<EntryType | ''>('');
  let due = $state<DueFilter>('any');
  let status = $state<StatusFilter>('any');
  let chosenLabels = $state<string[]>([]);
  let labels = $state.raw<Array<Pick<Label, 'name' | 'color'>>>([]);
  /** Null as long as there is nothing to search for. */
  let results = $state.raw<SearchResult[] | null>(null);
  let searching = $state(false);
  let error = $state('');
  let wasOpen = false;

  $effect(() => {
    if (open && !wasOpen) {
      untrack(() => {
        query = initialQuery;
        type = '';
        due = 'any';
        status = 'any';
        chosenLabels = [];
      });
      void loadLabels();
    }
    wasOpen = open;
  });

  async function loadLabels() {
    try {
      labels = (await apiRequest<{ labels: typeof labels }>('/api/search/labels')).labels;
    } catch {
      labels = []; // The search works without them
    }
  }

  let request = $derived.by(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (type) params.set('type', type);
    for (const name of chosenLabels) params.append('label', name);
    for (const [key, value] of Object.entries(dueFilterRange(due))) params.set(key, value);
    const isDone = wantedStatus(status, due);
    if (isDone !== undefined) params.set('done', String(isDone));
    return params.size > 0 ? `/api/search?${params}&limit=${LIMIT}` : null;
  });

  $effect(() => {
    if (!open || !request) {
      results = null;
      searching = false;
      return;
    }
    const url = request;
    const controller = new AbortController();
    searching = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<{ results: SearchResult[] }>(url, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        results = res.results;
        error = '';
      } catch (err) {
        if (controller.signal.aborted) return;
        error = err instanceof Error ? err.message : m.the_search_failed();
      }
      searching = false;
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  let statusText = $derived.by(() => {
    if (error) return '';
    if (!results) return searching ? m.searching() : '';
    if (results.length === 0) return searching ? m.searching() : m.nothing_found();
    if (results.length === LIMIT) return m.the_first_count_results({ count: LIMIT });
    return m.count_results({ count: results.length });
  });

  function toggleLabel(name: string) {
    chosenLabels = chosenLabels.includes(name)
      ? chosenLabels.filter((other) => other !== name)
      : [...chosenLabels, name];
  }

  let fieldEl = $state<HTMLInputElement | null>(null);
  let listEl = $state<HTMLUListElement | null>(null);

  /** Moves between the field and the results with the arrow keys. */
  function handleKeyDown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const stops = [fieldEl, ...(listEl?.querySelectorAll('a') ?? [])];
    const index = stops.findIndex((el) => el === document.activeElement);
    if (index === -1) return;
    e.preventDefault();
    stops[index + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const selectClass = 'min-w-0 flex-1 text-xs sm:flex-none';
</script>

<Modal {open} title={m.search()} wide {onClose}>
  {#snippet icon()}<Search class="h-4 w-4" />{/snippet}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="kanban-scroll flex max-h-[calc(var(--safe-height)*0.7)] flex-col overflow-y-auto"
    onkeydown={handleKeyDown}
  >
    <form
      role="search"
      aria-label={m.all_boards()}
      onsubmit={(e) => {
        e.preventDefault();
        if (!searching) listEl?.querySelector('a')?.click();
      }}
      class="shrink-0 space-y-3 border-b border-[var(--border)] px-6 py-4"
    >
      <!-- svelte-ignore a11y_autofocus -->
      <input
        bind:this={fieldEl}
        type="search"
        autofocus
        bind:value={query}
        placeholder={m.search_titles_text_links_and_comments_placeholder()}
        aria-label={m.search_titles_text_links_and_comments()}
        class="{fieldClass} w-full text-sm"
      />
      <div class="flex flex-wrap items-center gap-2">
        <select bind:value={type} aria-label={m.type()} class="{fieldClass} {selectClass}">
          <option value="">{m.all_types()}</option>
          {#each TYPES as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
        <select bind:value={due} aria-label={m.due_date()} class="{fieldClass} {selectClass}">
          {#each DUE_FILTERS as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
        <select bind:value={status} aria-label={m.status()} class="{fieldClass} {selectClass}">
          {#each STATUS_FILTERS as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </div>
      {#if labels.length > 0}
        <div
          role="group"
          aria-label={m.labels()}
          class="kanban-scroll flex max-h-24 flex-wrap gap-2 overflow-y-auto p-0.5"
        >
          {#each labels as label (label.name)}
            <button
              type="button"
              aria-pressed={chosenLabels.includes(label.name)}
              title={m.filter_by_label_name({ name: label.name })}
              onclick={() => toggleLabel(label.name)}
              class="inline-flex max-w-40 cursor-pointer rounded-full"
            >
              <LabelChip {label} checked={chosenLabels.includes(label.name)} />
            </button>
          {/each}
        </div>
      {/if}
    </form>

    <div class="kanban-scroll min-h-40 flex-1 overflow-y-auto px-4 py-3">
      <p role="status" class="px-2 pb-2 text-xs text-[var(--text-secondary)] tabular-nums">
        {statusText}
      </p>
      {#if error}
        <p role="alert" class="px-2 text-sm text-[var(--danger)]">{error}</p>
      {:else if results}
        <ul bind:this={listEl} aria-label={m.results()} class="space-y-1">
          {#each results as hit (hit.id)}
            <li>
              <a
                href={entryHref(hit)}
                onclick={onClose}
                class="block rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-muted)] focus-visible:bg-[var(--bg-muted)] focus-visible:outline-offset-[-2px]"
              >
                <span
                  class="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]"
                >
                  <EntryTypeIcon type={hit.type} />
                  <span class="min-w-0 truncate">{hit.title}</span>
                  {#if hit.isDone}
                    <span class="inline-flex shrink-0" title={m.is_done()}>
                      <CircleCheck class="h-3.5 w-3.5 text-[var(--done)]" aria-hidden="true" />
                      <span class="sr-only">{m.is_done_in_brackets()}</span>
                    </span>
                  {/if}
                  {#if hit.dueDate}
                    <span class="ml-auto shrink-0 text-xs text-[var(--text-secondary)]">
                      {m.due_on_date({ date: formatDueDate(hit.dueDate) })}
                    </span>
                  {/if}
                </span>
                {#if hit.snippet}
                  <span class="mt-0.5 line-clamp-2 pl-5 text-xs text-[var(--text-secondary)]">
                    {hit.isComment ? m.comment() : ''}{hit.snippet}
                  </span>
                {/if}
                <span class="mt-0.5 block truncate pl-5 text-xs text-[var(--text-muted)]">
                  {hit.archived ? m.archived() : ''}{hit.location}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      {:else if !searching}
        <p class="px-2 text-sm text-[var(--text-secondary)]">
          {m.enter_a_term_or_choose_a_filter()}
        </p>
      {/if}
    </div>
  </div>
</Modal>
