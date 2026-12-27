<script lang="ts">
  import { CalendarDays, FolderInput, Tag } from '@lucide/svelte';
  import { countEntries, type BulkChange } from '#lib/board-selection.svelte.js';
  import { collectMoveBoardOptions } from '#lib/dnd.js';
  import { personName } from '#lib/people.js';
  import type { BoardTreeNode, EntrySummary, Label, Person } from '#lib/types.js';
  import LabelChip from './LabelChip.svelte';
  import Modal from './Modal.svelte';

  let {
    kind,
    entries,
    currentBoardId,
    boardTree,
    owner,
    labels,
    busy,
    onApply,
    onClose,
  }: {
    /** What to change, or null while the dialog is closed. */
    kind: 'move' | 'label' | 'due' | null;
    entries: EntrySummary[];
    currentBoardId: string;
    boardTree: BoardTreeNode[];
    /** Owner of the board, if it belongs to somebody else. */
    owner: Person | null;
    labels: Label[];
    busy: boolean;
    onApply: (change: BulkChange) => void;
    onClose: () => void;
  } = $props();

  const uid = $props.id();
  let boardId = $state('');
  let columnId = $state('');
  let dueDate = $state('');
  /** Labels that were ticked or unticked. All others stay as they are. */
  let labelChanges = $state<Record<string, boolean>>({});
  let wasOpen = false;

  let targets = $derived(
    kind === 'move'
      ? collectMoveBoardOptions(
          boardTree,
          entries.filter((e) => e.type === 'board' || e.type === 'collection').map((e) => e.id),
          owner?.id,
        ).filter((b) => b.type === 'collection' || b.columns.length > 0)
      : [],
  );
  let target = $derived(targets.find((b) => b.id === boardId));
  let columns = $derived(target?.type === 'board' ? target.columns : []);
  let addedLabels = $derived(Object.keys(labelChanges).filter((id) => labelChanges[id]));
  let removedLabels = $derived(Object.keys(labelChanges).filter((id) => !labelChanges[id]));

  $effect(() => {
    if (kind && !wasOpen) {
      boardId = targets.some((b) => b.id === currentBoardId)
        ? currentBoardId
        : (targets[0]?.id ?? '');
      columnId = targets.find((b) => b.id === boardId)?.columns[0]?.id ?? '';
      dueDate = '';
      labelChanges = {};
    }
    wasOpen = kind !== null;
  });

  const countWith = (id: string) => entries.filter((e) => e.labelIds.includes(id)).length;

  function toggleLabel(id: string, checked: boolean) {
    const before = countWith(id);
    const { [id]: _, ...rest } = labelChanges;
    const isUnchanged = checked ? before === entries.length : before === 0;
    labelChanges = isUnchanged ? rest : { ...rest, [id]: checked };
  }

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    if (kind === 'label') onApply({ action: 'label', add: addedLabels, remove: removedLabels });
    else if (kind === 'due') onApply({ action: 'due', dueDate });
    else if (target?.type === 'collection') onApply({ action: 'move', targetBoardId: boardId });
    else onApply({ action: 'move', columnId });
  }

  const labelClass = 'mb-1.5 block text-xs font-medium text-[var(--text-secondary)]';
  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]';
</script>

<Modal
  open={kind !== null}
  title={kind === 'label' ? 'Change labels' : kind === 'due' ? 'Set due date' : 'Move entries'}
  {onClose}
>
  {#snippet icon()}
    {#if kind === 'label'}
      <Tag class="h-4 w-4" />
    {:else if kind === 'due'}
      <CalendarDays class="h-4 w-4" />
    {:else}
      <FolderInput class="h-4 w-4" />
    {/if}
  {/snippet}
  <form onsubmit={submit} class="space-y-4 px-6 py-5">
    <p class="text-sm text-[var(--text-secondary)]">
      This changes {countEntries(entries.length)}.
    </p>
    {#if kind === 'move'}
      <div>
        <label for={`${uid}-board`} class={labelClass}>Board location</label>
        <select
          id={`${uid}-board`}
          bind:value={boardId}
          onchange={() => (columnId = columns[0]?.id ?? '')}
          class="w-full {fieldClass}"
        >
          {#each targets as option (option.id)}
            <option value={option.id}>
              {option.label}{option.id === currentBoardId ? ' (current)' : ''}
            </option>
          {/each}
        </select>
      </div>
      {#if columns.length > 0}
        <div>
          <label for={`${uid}-column`} class={labelClass}>Column</label>
          <select id={`${uid}-column`} bind:value={columnId} class="w-full {fieldClass}">
            {#each columns as column (column.id)}
              <option value={column.id}>{column.title}</option>
            {/each}
          </select>
        </div>
      {/if}
    {:else if kind === 'label'}
      {#if labels.length === 0}
        <p class="text-sm text-[var(--text-primary)]">
          {owner
            ? `Only ${personName(owner)} can add labels to this board.`
            : 'You have no labels yet. Create them with Manage labels in the sidebar.'}
        </p>
      {:else}
        <fieldset class="min-w-0">
          <legend class="sr-only">Labels</legend>
          <ul class="kanban-scroll max-h-[calc(var(--safe-height)*0.4)] space-y-2 overflow-y-auto">
            {#each labels as label (label.id)}
              {const count = $derived(countWith(label.id))}
              {const change = $derived(labelChanges[label.id])}
              <li>
                <label class="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={change ?? (count > 0 && count === entries.length)}
                    indeterminate={change === undefined && count > 0 && count < entries.length}
                    onchange={(e) => toggleLabel(label.id, e.currentTarget.checked)}
                    class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
                  />
                  <LabelChip {label} />
                  {#if change === undefined && count > 0 && count < entries.length}
                    <span class="text-xs text-[var(--text-secondary)]">on {count}</span>
                  {/if}
                </label>
              </li>
            {/each}
          </ul>
        </fieldset>
      {/if}
    {:else}
      <div>
        <label for={`${uid}-due`} class={labelClass}>Due date</label>
        <input id={`${uid}-due`} type="date" bind:value={dueDate} required class={fieldClass} />
      </div>
    {/if}
    <div class="flex flex-wrap items-center justify-end gap-2">
      {#if kind === 'due'}
        <button
          type="button"
          disabled={busy || !entries.some((e) => e.dueDate)}
          onclick={() => onApply({ action: 'due', dueDate: null })}
          class="mr-auto cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Remove due date
        </button>
      {/if}
      <button
        type="submit"
        disabled={busy ||
          (kind === 'label' && addedLabels.length + removedLabels.length === 0) ||
          (kind === 'move' && !target)}
        class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {kind === 'move' ? 'Move' : 'Save'}
      </button>
    </div>
  </form>
</Modal>
