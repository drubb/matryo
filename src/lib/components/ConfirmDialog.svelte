<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';

  let {
    open = false,
    title,
    message,
    details = [],
    confirmLabel = m.confirm(),
    alternativeLabel = '',
    cancelLabel = m.cancel(),
    destructive = false,
    onConfirm,
    onAlternative,
    onCancel,
  }: {
    open: boolean;
    title: string;
    message: string;
    /** What the question is about, as a list below it. */
    details?: string[];
    confirmLabel?: string;
    /** A second way to go on, if there is one. */
    alternativeLabel?: string;
    cancelLabel?: string;
    destructive?: boolean;
    onConfirm: () => void;
    onAlternative?: () => void;
    onCancel: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  const titleId = `confirm-title-${Math.random().toString(36).slice(2, 9)}`;

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    const cleanup = attachLightDismissFallback(el, () => {
      if (el.open) el.close('cancel');
    });
    return cleanup;
  });

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  });

  function handleClose() {
    if (!dialogEl) return;
    const val = dialogEl.returnValue;
    dialogEl.returnValue = '';
    if (val === 'confirm') {
      onConfirm();
    } else if (val === 'alternative') {
      onAlternative?.();
    } else {
      onCancel();
    }
  }
</script>

<!-- svelte-ignore a11y_autofocus -->
<dialog
  bind:this={dialogEl}
  aria-labelledby={titleId}
  onclose={handleClose}
  {...{ closedby: 'any' } as Record<string, string>}
>
  <form method="dialog" class="p-6">
    <h1 id={titleId} class="text-lg font-semibold text-[var(--text-primary)]">{title}</h1>
    <p class="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">{message}</p>
    {#if details.length > 0}
      <ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--text-primary)]">
        {#each details as detail (detail)}
          <li>{detail}</li>
        {/each}
      </ul>
    {/if}
    <div class="mt-6 flex flex-wrap items-center justify-end gap-2.5">
      <button
        type="submit"
        value="cancel"
        autofocus
        class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
      >
        {cancelLabel}
      </button>
      {#if alternativeLabel}
        <button
          type="submit"
          value="alternative"
          class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          {alternativeLabel}
        </button>
      {/if}
      <button
        type="submit"
        value="confirm"
        class="cursor-pointer rounded-lg px-4 py-2 text-sm font-medium transition-colors {destructive
          ? 'bg-[var(--danger)] text-[var(--danger-text)] hover:opacity-90'
          : 'bg-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent-hover)]'}"
      >
        {confirmLabel}
      </button>
    </div>
  </form>
</dialog>
