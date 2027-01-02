<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { invalidateAll } from '$app/navigation';
  import { tick, untrack } from 'svelte';
  import { ArrowDown, ArrowUp, CircleCheck, Pencil, Plus, Trash2, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { BoardTemplateDetail } from '#lib/types.js';

  /** Changes a template or creates one, in a dialog that is open as long as this is rendered. */
  let {
    template,
    canShare,
    onClose,
  }: {
    /** Null for a new one. */
    template: BoardTemplateDetail | null;
    /** Whether there is anyone to offer the template to. */
    canShare: boolean;
    onClose: () => void;
  } = $props();

  interface Row {
    key: number;
    title: string;
    marksDone: boolean;
    /** Position in the saved template. New columns have none. */
    from: number | null;
    entryCount: number;
  }

  const id = $props.id();
  // What the changes are based on, even if the list around it is loaded again
  const saved = untrack(() => template);
  const savedColumns = saved?.columns ?? [];
  let nextKey = savedColumns.length;
  let dialogEl = $state<HTMLDialogElement | null>(null);
  let keepEditingBtn = $state<HTMLButtonElement | null>(null);
  let listEl = $state<HTMLUListElement | null>(null);
  let name = $state(saved?.name ?? '');
  let description = $state(saved?.description ?? '');
  let isShared = $state(false);
  let rows = $state<Row[]>(
    saved ? savedColumns.map((c, i) => ({ ...c, key: i, from: i })) : [createRow()],
  );
  let saving = $state(false);
  let error = $state('');
  let confirmingDiscard = $state(false);
  let announcement = $state('');

  let hasNewColumns = $derived(
    rows.length !== savedColumns.length ||
      rows.some(
        (row, i) =>
          row.from !== i ||
          row.title.trim() !== savedColumns[i].title ||
          row.marksDone !== savedColumns[i].marksDone,
      ),
  );
  const currentState = () =>
    JSON.stringify([
      name.trim(),
      description,
      isShared,
      rows.map((r) => [r.title.trim(), r.marksDone, r.from]),
    ]);
  const initialState = currentState();
  let isDirty = $derived(currentState() !== initialState);
  let lostEntries = $derived(
    savedColumns.reduce(
      (sum, c, i) => (rows.some((row) => row.from === i) ? sum : sum + c.entryCount),
      0,
    ),
  );

  $effect(() => {
    dialogEl?.showModal();
  });

  $effect(() => {
    if (confirmingDiscard) keepEditingBtn?.focus();
  });

  function requestClose() {
    if (saving) return;
    if (isDirty) confirmingDiscard = true;
    else dialogEl?.close();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    // Browsers close a dialog after the second time, even if `cancel` is prevented
    e.preventDefault();
    if (confirmingDiscard) confirmingDiscard = false;
    else requestClose();
  }

  const nameOf = (row: Row, index: number) =>
    row.title.trim() || m.column_number({ number: index + 1 });

  function createRow(): Row {
    return { key: nextKey++, title: '', marksDone: false, from: null, entryCount: 0 };
  }

  async function addColumn() {
    rows.push(createRow());
    await tick();
    listEl?.querySelector<HTMLInputElement>('li:last-child input')?.focus();
  }

  async function removeColumn(index: number) {
    rows.splice(index, 1);
    await tick();
    // The focus would be lost together with the button
    const buttons = listEl?.querySelectorAll<HTMLButtonElement>('button[data-action="remove"]');
    const next = buttons?.[Math.min(index, rows.length - 1)];
    (next ?? dialogEl?.querySelector<HTMLButtonElement>('button[data-action="add"]'))?.focus();
  }

  async function moveColumn(index: number, step: 1 | -1) {
    const target = index + step;
    const [row] = rows.splice(index, 1);
    rows.splice(target, 0, row);
    announcement = m.moved_column_to_position({
      title: nameOf(row, target),
      position: target + 1,
      count: rows.length,
    });
    await tick();
    // At the end of the list, only the button for the other direction is left
    const item = listEl?.children[target];
    const button = (action: string) =>
      item?.querySelector<HTMLButtonElement>(`button[data-action="${action}"]:not(:disabled)`);
    (step < 0 ? (button('up') ?? button('down')) : (button('down') ?? button('up')))?.focus();
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    saving = true;
    error = '';
    try {
      if (saved) {
        const after = rows.map(({ title, marksDone, from }) => ({ title, marksDone, from }));
        await apiRequest(`/api/templates/${encodeURIComponent(saved.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name,
            description,
            columns: hasNewColumns ? { before: savedColumns, after } : undefined,
          }),
        });
      } else {
        const columns = rows.map(({ title, marksDone }) => ({ title, marksDone }));
        await apiRequest('/api/templates', {
          method: 'POST',
          body: JSON.stringify({ name, description, columns, isShared }),
        });
      }
      toasts.show(m.saved_template_name({ name: name.trim() }), 'success');
      await invalidateAll();
      dialogEl?.close();
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_save_template();
    } finally {
      saving = false;
    }
  }
</script>

{#snippet iconButton(
  action: string,
  title: string,
  label: string,
  Icon: typeof ArrowUp,
  disabled: boolean,
  onclick: () => void,
)}
  <button
    type="button"
    data-action={action}
    {title}
    aria-label={label}
    {disabled}
    {onclick}
    class={[
      'shrink-0 cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors disabled:cursor-default disabled:opacity-40',
      action === 'remove'
        ? 'hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]'
        : 'enabled:hover:bg-[var(--bg-muted)] enabled:hover:text-[var(--text-primary)]',
    ]}
  >
    <Icon class="h-4 w-4" />
  </button>
{/snippet}

<!-- A click next to it does not close it, so that no changes are lost -->
<!-- svelte-ignore a11y_autofocus -->
<dialog
  bind:this={dialogEl}
  aria-labelledby={`${id}-heading`}
  onkeydown={handleKeyDown}
  oncancel={(e) => {
    e.preventDefault();
    requestClose();
  }}
  onclose={onClose}
  {...{ closedby: 'closerequest' } as Record<string, string>}
>
  <form onsubmit={handleSubmit} class="flex flex-col">
    <div class="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
      <div class="flex items-center gap-2">
        <span
          class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          {#if saved}<Pencil class="h-4 w-4" />{:else}<Plus class="h-4 w-4" />{/if}
        </span>
        <h1 id={`${id}-heading`} class="text-base font-semibold text-[var(--text-primary)]">
          {saved ? m.edit_template() : m.new_template()}
        </h1>
      </div>
      <button
        type="button"
        onclick={requestClose}
        aria-label={m.close_dialog()}
        title={m.close_dialog()}
        class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div
      class="kanban-scroll max-h-[calc(var(--safe-height)*0.6)] space-y-4 overflow-y-auto px-6 py-5"
    >
      {#if saved}
        <p class="text-xs text-[var(--text-secondary)]">
          {saved.isShared
            ? m.changes_to_a_shared_template_apply_to_everyone()
            : m.boards_made_from_this_template_stay()}
        </p>
      {/if}

      <div>
        <label
          for={`${id}-name`}
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          {m.template_name()}
        </label>
        <input
          id={`${id}-name`}
          type="text"
          bind:value={name}
          required
          maxlength="120"
          autofocus={!saved}
          placeholder={m.e_g_sprint_workflow()}
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <div>
        <label
          for={`${id}-description`}
          class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
        >
          {m.description_optional()}
        </label>
        <input
          id={`${id}-description`}
          type="text"
          bind:value={description}
          maxlength="1000"
          placeholder={m.when_to_use_this_template()}
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <fieldset class="min-w-0">
        <legend class="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
          {m.columns()}
        </legend>
        <ul bind:this={listEl} class="space-y-2">
          {#each rows as row, i (row.key)}
            <li>
              <div class="flex items-center gap-1">
                <input
                  type="text"
                  bind:value={row.title}
                  required
                  maxlength="120"
                  placeholder={m.column_title_placeholder()}
                  aria-label={m.title_of_column_number({ number: i + 1 })}
                  aria-describedby={row.entryCount > 0 ? `${id}-entries-${row.key}` : undefined}
                  class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onclick={() => (row.marksDone = !row.marksDone)}
                  aria-label={m.column_title_marks_entries_as_done({ title: nameOf(row, i) })}
                  aria-pressed={row.marksDone}
                  title={row.marksDone
                    ? m.entries_become_done_in_this_column()
                    : m.mark_entries_in_this_column_as_done()}
                  class="shrink-0 cursor-pointer rounded-lg p-1.5 transition-colors hover:bg-[var(--bg-muted)] {row.marksDone
                    ? 'text-[var(--done)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
                >
                  <CircleCheck class="h-4 w-4" />
                </button>
                {@render iconButton(
                  'up',
                  m.move_up(),
                  m.move_title_up({ title: nameOf(row, i) }),
                  ArrowUp,
                  i === 0,
                  () => moveColumn(i, -1),
                )}
                {@render iconButton(
                  'down',
                  m.move_down(),
                  m.move_title_down({ title: nameOf(row, i) }),
                  ArrowDown,
                  i === rows.length - 1,
                  () => moveColumn(i, 1),
                )}
                {@render iconButton(
                  'remove',
                  m.remove(),
                  m.remove_name({ name: nameOf(row, i) }),
                  Trash2,
                  false,
                  () => removeColumn(i),
                )}
              </div>
              {#if row.entryCount > 0}
                <p
                  id={`${id}-entries-${row.key}`}
                  class="mt-0.5 px-1 text-xs text-[var(--text-secondary)]"
                >
                  {m.count_entries({ count: row.entryCount })}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
        {#if rows.length === 0}
          <p class="text-xs text-[var(--text-muted)]">{m.empty_0_columns()}</p>
        {/if}
        <button
          type="button"
          data-action="add"
          onclick={addColumn}
          class="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          <Plus class="h-3.5 w-3.5" />
          {m.add_column()}
        </button>
      </fieldset>

      {#if !saved && canShare}
        <label
          class="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)]"
        >
          <input
            type="checkbox"
            bind:checked={isShared}
            class="h-3.5 w-3.5 rounded border-[var(--border)]"
          />
          {m.make_available_to_everyone()}
        </label>
      {/if}

      <p class="sr-only" aria-live="polite">{announcement}</p>
    </div>

    <!-- Outside of the part that scrolls, so nobody misses it -->
    {#if error || lostEntries > 0}
      <div class="space-y-2 border-t border-[var(--border)] px-6 py-3">
        {#if lostEntries > 0}
          <p role="status" class="text-xs font-medium text-[var(--danger)]">
            {m.saving_removes_count_entries_from_template({ count: lostEntries })}
          </p>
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
    {/if}

    <div
      class="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
    >
      {#if confirmingDiscard}
        <p class="mr-auto text-sm font-medium text-[var(--text-primary)]">
          {m.discard_unsaved_changes()}
        </p>
        <button
          type="button"
          bind:this={keepEditingBtn}
          onclick={() => (confirmingDiscard = false)}
          class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          {m.keep_editing()}
        </button>
        <button
          type="button"
          onclick={() => dialogEl?.close()}
          class="cursor-pointer rounded-lg bg-[var(--danger)] px-3.5 py-1.5 text-sm font-medium text-[var(--danger-text)] transition-colors hover:opacity-90"
        >
          {m.discard()}
        </button>
      {:else}
        <button
          type="button"
          onclick={requestClose}
          class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          {m.cancel()}
        </button>
        <button
          type="submit"
          disabled={saving || !isDirty || !name.trim()}
          class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-default disabled:opacity-60"
        >
          {saving ? m.saving() : m.save()}
        </button>
      {/if}
    </div>
  </form>
</dialog>
