<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { onMount, tick } from 'svelte';
  import { goto, invalidateAll, replaceState } from '$app/navigation';
  import { apiRequest } from '#lib/api.js';
  import { collectMoveBoardOptions } from '#lib/dnd.js';
  import { entryHref } from '#lib/hrefs.js';
  import {
    readSharedContent,
    readShareTarget,
    storeShareTarget,
    type SharedContent,
  } from '#lib/shared-content.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { BoardDetail, CreateEntryPayload, EntrySummary } from '#lib/types.js';
  import CreateEntryForm from '#lib/components/CreateEntryForm.svelte';

  let { data } = $props();

  let targets = $derived(
    collectMoveBoardOptions(data.boardTree).filter(
      (b) => b.type === 'collection' || b.columns.length > 0,
    ),
  );
  let boardId = $state('');
  let columnId = $state('');
  let target = $derived(targets.find((b) => b.id === boardId));
  let columns = $derived(target?.type === 'board' ? target.columns : []);

  /** Only known in the browser, since it usually comes after the `#`. */
  let shared = $state.raw<SharedContent | null>(null);
  let saved = $state.raw<{ title: string; place: string; href: string } | null>(null);
  let savedEl = $state<HTMLElement | null>(null);

  onMount(() => {
    // From the service worker after the `#`, otherwise as a normal query
    const params = new URLSearchParams(location.hash.slice(1) || location.search);
    const last = readShareTarget();
    boardId = targets.find((b) => b.id === last?.boardId)?.id ?? targets[0]?.id ?? '';
    columnId = columns.find((c) => c.id === last?.columnId)?.id ?? columns[0]?.id ?? '';
    shared = readSharedContent(params);
  });

  async function save(payload: CreateEntryPayload) {
    if (!target) return;
    const place =
      target.type === 'collection' ? target.label : `${target.label} / ${columnTitle()}`;
    try {
      let destination = columnId;
      if (target.type === 'collection') {
        // The tree does not list the hidden column of a collection
        const path = `/api/boards/${encodeURIComponent(boardId)}`;
        destination = (await apiRequest<BoardDetail>(path)).columns[0].id;
      }
      const entry = await apiRequest<EntrySummary>(
        `/api/columns/${encodeURIComponent(destination)}/entries`,
        { method: 'POST', body: JSON.stringify(payload) },
      );
      storeShareTarget({ boardId, columnId });
      saved = { title: entry.title, place, href: entryHref({ ...entry, boardId }) };
      // Reloading the page should not offer the same thing again
      replaceState('/share', {});
      await tick();
      savedEl?.focus();
      await invalidateAll();
    } catch (err) {
      toasts.showError(err, m.failed_to_save());
      throw err; // Keeps the form open
    }
  }

  const columnTitle = () => columns.find((c) => c.id === columnId)?.title ?? '';

  const labelClass = 'mb-1.5 block text-xs font-medium text-[var(--text-secondary)]';
  const fieldClass =
    'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]';
</script>

<div class="kanban-scroll h-full overflow-y-auto">
  <div class="mx-auto max-w-lg space-y-4 px-5 pt-4 pb-10">
    <h1 class="text-xl font-bold tracking-tight text-[var(--text-primary)]">
      {m.save_to_matryo()}
    </h1>
    {#if saved}
      <div
        bind:this={savedEl}
        tabindex="-1"
        role="status"
        class="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 text-sm wrap-anywhere text-[var(--text-primary)]"
      >
        <p>{m.saved_title_in_place({ title: saved.title, place: saved.place })}</p>
        <p>
          <a
            href={saved.href}
            class="font-semibold text-[var(--accent)] underline underline-offset-2"
          >
            {m.show_it_on_the_board()}
          </a>
        </p>
      </div>
    {:else if targets.length === 0}
      <p class="text-sm text-[var(--text-secondary)]">
        {m.there_is_no_board_with_a_column()}
      </p>
    {:else if shared}
      <div>
        <label for="share-board" class={labelClass}>{m.board()}</label>
        <select
          id="share-board"
          bind:value={boardId}
          onchange={() => (columnId = columns[0]?.id ?? '')}
          class={fieldClass}
        >
          {#each targets as option (option.id)}
            <option value={option.id}>{option.label}</option>
          {/each}
        </select>
      </div>
      {#if columns.length > 0}
        <div>
          <label for="share-column" class={labelClass}>{m.column()}</label>
          <select id="share-column" bind:value={columnId} class={fieldClass}>
            {#each columns as column (column.id)}
              <option value={column.id}>{column.title}</option>
            {/each}
          </select>
        </div>
      {/if}
      <CreateEntryForm
        {shared}
        templates={data.templates}
        onCreate={save}
        onCancel={() => goto('/')}
      />
    {/if}
  </div>
</div>
