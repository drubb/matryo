<script lang="ts">
  import { AlertCircle, CheckCircle2, X } from '@lucide/svelte';

  let {
    message,
    tone = 'error',
    onClose,
  }: {
    message: string;
    tone?: 'error' | 'success' | 'info';
    onClose: () => void;
  } = $props();
</script>

<div
  role={tone === 'error' ? 'alert' : 'status'}
  class="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg {tone ===
  'error'
    ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
    : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]'}"
>
  {#if tone === 'error'}
    <span class="mt-0.5 inline-flex shrink-0" title="Error">
      <AlertCircle class="h-4 w-4" aria-hidden="true" />
    </span>
  {:else}
    <span class="mt-0.5 inline-flex shrink-0 text-[var(--accent)]" title={tone === 'success' ? 'Success' : 'Info'}>
      <CheckCircle2 class="h-4 w-4" aria-hidden="true" />
    </span>
  {/if}
  <p class="flex-1 leading-snug">{message}</p>
  <button
    type="button"
    onclick={onClose}
    aria-label="Dismiss notification"
    title="Dismiss notification"
    class="cursor-pointer rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
  >
    <X class="h-4 w-4" />
  </button>
</div>
