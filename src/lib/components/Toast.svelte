<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { AlertCircle, CheckCircle2, X } from '@lucide/svelte';
  import { toasts } from '#lib/toast.svelte.js';

  let toast = $derived(toasts.current);
  let action = $derived(toast?.action);
</script>

{#if toast}
  <div
    role={toast.tone === 'error' ? 'alert' : 'status'}
    onpointerenter={() => toasts.pause()}
    onpointerleave={() => toasts.resume()}
    onfocusin={() => toasts.pause()}
    onfocusout={() => toasts.resume()}
    class="fixed right-[calc(1rem+var(--safe-right))] bottom-[calc(1rem+var(--safe-bottom))] z-50 flex max-w-sm items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg {toast.tone ===
    'error'
      ? 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
      : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]'}"
  >
    {#if toast.tone === 'error'}
      <span class="mt-0.5 inline-flex shrink-0" title={m.error()}>
        <AlertCircle class="h-4 w-4" aria-hidden="true" />
      </span>
    {:else}
      <span
        class="mt-0.5 inline-flex shrink-0 text-[var(--accent)]"
        title={toast.tone === 'success' ? m.success() : m.info()}
      >
        <CheckCircle2 class="h-4 w-4" aria-hidden="true" />
      </span>
    {/if}
    <p class="flex-1 leading-snug">{toast.message}</p>
    {#if action}
      <button
        type="button"
        onclick={() => {
          const run = action.run; // `action` is gone once the message is dismissed
          toasts.dismiss();
          void run();
        }}
        class="cursor-pointer font-semibold text-[var(--accent)] hover:underline"
      >
        {action.label}
      </button>
    {/if}
    <button
      type="button"
      onclick={() => toasts.dismiss()}
      aria-label={m.dismiss_notification()}
      title={m.dismiss_notification()}
      class="cursor-pointer rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
    >
      <X class="h-4 w-4" />
    </button>
  </div>
{/if}
