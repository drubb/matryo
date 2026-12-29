<script lang="ts" generics="Modal">
  import type { Snippet } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { toasts } from '#lib/toast.svelte.js';

  /**
   * Loads the code of a dialog when it opens for the first time, so pages start without it. The
   * dialog then stays on the page, since it handles closing itself.
   */
  let {
    open,
    load,
    children,
    onFail,
  }: {
    open: boolean;
    load: () => Promise<{ default: Modal }>;
    /** Renders the dialog, which gets `open` and everything else there. */
    children: Snippet<[Modal]>;
    /** Has to reset what `open` depends on, so that another try is possible. */
    onFail: () => void;
  } = $props();

  let modal = $state.raw<Modal | null>(null);

  $effect(() => {
    if (!open || modal) return;
    load().then(
      (module) => (modal = module.default),
      () => {
        onFail();
        toasts.show(m.failed_to_load(), 'error', {
          label: m.reload(),
          run: () => location.reload(),
        });
      },
    );
  });
</script>

{#if modal}
  {@render children(modal)}
{/if}
