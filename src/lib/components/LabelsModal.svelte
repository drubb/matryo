<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { Tag, Trash2 } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import type { Label, LabelColor } from '#lib/types.js';
  import LabelColorSelect from './LabelColorSelect.svelte';
  import Modal from './Modal.svelte';
  import NewLabelForm from './NewLabelForm.svelte';

  let { open, labels, onClose }: { open: boolean; labels: Label[]; onClose: () => void } = $props();

  let confirmingId = $state<string | null>(null);
  let error = $state('');

  async function run(request: () => Promise<unknown>) {
    error = '';
    try {
      await request();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to update label';
    }
    // Also after a failure, so the fields show the stored values again.
    await invalidateAll();
  }

  const update = (label: Label, patch: { name?: string; color?: LabelColor }) =>
    run(() =>
      apiRequest(`/api/labels/${encodeURIComponent(label.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    );

  function rename(label: Label, input: HTMLInputElement) {
    const name = input.value.trim();
    if (!name) input.value = label.name;
    else if (name !== label.name) void update(label, { name });
  }

  async function remove(label: Label) {
    confirmingId = null;
    await run(() =>
      apiRequest(`/api/labels/${encodeURIComponent(label.id)}`, { method: 'DELETE' }),
    );
  }
</script>

<Modal
  {open}
  title="Labels"
  onClose={() => {
    confirmingId = null;
    error = '';
    onClose();
  }}
>
  {#snippet icon()}<Tag class="h-4 w-4" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.6)] space-y-3 overflow-y-auto px-6 py-5"
  >
    {#if labels.length === 0}
      <p class="text-sm text-[var(--text-muted)]">
        No labels yet. Create one here, then assign it when you edit an entry.
      </p>
    {/if}
    <ul class="space-y-2">
      {#each labels as label (label.id)}
        <li class="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={label.name}
            maxlength="40"
            aria-label={`Name of label ${label.name}`}
            onchange={(e) => rename(label, e.currentTarget)}
            class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
          />
          <LabelColorSelect
            bind:value={() => label.color, (color) => void update(label, { color })}
            label={`Color of label ${label.name}`}
          />
          {#if confirmingId === label.id}
            <button
              type="button"
              onclick={() => remove(label)}
              class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90"
            >
              Delete{label.usageCount > 0 ? ` (used ${label.usageCount}×)` : ''}
            </button>
          {:else}
            <button
              type="button"
              onclick={() => (confirmingId = label.id)}
              aria-label={`Delete label ${label.name}`}
              title="Delete label"
              class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}
    <div class="border-t border-[var(--border)] pt-3">
      <NewLabelForm onCreated={() => invalidateAll()} />
    </div>
  </div>
</Modal>
