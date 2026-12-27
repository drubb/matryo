<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Plus, X } from '@lucide/svelte';

  let { onAdd }: { onAdd: (title: string) => Promise<boolean> } = $props();

  let adding = $state(false);
  let title = $state('');
  let busy = $state(false);
  let inputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (adding) inputEl?.focus();
  });

  function cancel() {
    adding = false;
    title = '';
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    busy = true;
    if (await onAdd(title.trim())) cancel();
    busy = false;
  }
</script>

<div class="w-[18.5rem] shrink-0">
  {#if !adding}
    <button
      type="button"
      onclick={() => (adding = true)}
      title={m.add_column()}
      class="flex w-full cursor-pointer items-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-column)]/50 px-4 py-3 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]"
    >
      <Plus class="h-4 w-4" />
      {m.add_column()}
    </button>
  {:else}
    <form
      onsubmit={submit}
      class="space-y-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-column)] p-3"
    >
      <input
        bind:this={inputEl}
        bind:value={title}
        type="text"
        required
        maxlength="120"
        aria-label={m.column_title()}
        placeholder={m.column_title_placeholder()}
        onkeydown={(e) => {
          if (e.key === 'Escape') cancel();
        }}
        class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
      />
      <div class="flex items-center gap-1.5">
        <button
          type="submit"
          disabled={busy || !title.trim()}
          class="flex-1 cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {busy ? m.adding() : m.add_column_button()}
        </button>
        <button
          type="button"
          onclick={cancel}
          aria-label={m.cancel()}
          title={m.cancel()}
          class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
    </form>
  {/if}
</div>
