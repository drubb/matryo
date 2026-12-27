<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import type { Snippet } from 'svelte';
  import { X } from '@lucide/svelte';
  import { attachLightDismissFallback } from '#lib/dialog.js';

  let {
    open = false,
    title,
    wide = false,
    icon,
    children,
    onClose,
  }: {
    open: boolean;
    title: string;
    wide?: boolean;
    icon: Snippet;
    children: Snippet;
    onClose: () => void;
  } = $props();

  const headingId = $props.id();
  let dialogEl = $state<HTMLDialogElement | null>(null);

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => el.close());
  });

  $effect(() => {
    if (open && !dialogEl?.open) dialogEl?.showModal();
    else if (!open && dialogEl?.open) dialogEl.close();
  });
</script>

<dialog
  bind:this={dialogEl}
  aria-labelledby={headingId}
  onclose={onClose}
  class={wide ? 'dialog-wide' : ''}
  {...{ closedby: 'any' } as Record<string, string>}
>
  <div class="flex items-center justify-between border-b border-[var(--border)] px-6 py-4">
    <div class="flex items-center gap-2">
      <span
        class="shrink-0 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
      >
        {@render icon()}
      </span>
      <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">{title}</h1>
    </div>
    <button
      type="button"
      onclick={() => dialogEl?.close()}
      aria-label={m.close_dialog()}
      title={m.close_dialog()}
      class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
    >
      <X class="h-4 w-4" />
    </button>
  </div>
  {#if open}
    {@render children()}
  {/if}
</dialog>
