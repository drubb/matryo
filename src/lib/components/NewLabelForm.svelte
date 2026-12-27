<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Plus } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { LABEL_COLORS, type LabelColor } from '#lib/label-colors.js';
  import type { Label } from '#lib/types.js';
  import LabelColorSelect from './LabelColorSelect.svelte';

  let { onCreated }: { onCreated: (label: Label) => void | Promise<void> } = $props();

  let name = $state('');
  let color = $state<LabelColor>('blue');
  let busy = $state(false);
  let error = $state('');

  // Not a <form>, because this also appears inside the entry dialog's own form.
  async function create() {
    if (!name.trim() || busy) return;
    busy = true;
    error = '';
    try {
      const label = await apiRequest<Label>('/api/labels', {
        method: 'POST',
        body: JSON.stringify({ name, color }),
      });
      await onCreated(label);
      name = '';
      color = LABEL_COLORS[(LABEL_COLORS.indexOf(color) + 1) % LABEL_COLORS.length];
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_create_label();
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-wrap items-center gap-1.5">
  <input
    type="text"
    bind:value={name}
    maxlength="40"
    placeholder={m.new_label()}
    aria-label={m.new_label_name()}
    onkeydown={(e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void create();
      }
    }}
    class="min-w-0 flex-1 basis-28 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
  />
  <LabelColorSelect bind:value={color} label={m.new_label_color()} />
  <button
    type="button"
    onclick={create}
    disabled={busy || !name.trim()}
    class="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
  >
    <Plus class="h-3 w-3" aria-hidden="true" />
    {m.add()}
  </button>
</div>
{#if error}
  <p role="alert" class="mt-1.5 text-xs text-[var(--danger)]">{error}</p>
{/if}
