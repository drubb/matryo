<script lang="ts">
  import type { Snippet } from 'svelte';
  import MatryoLogo from './MatryoLogo.svelte';
  import ThemeToggle from './ThemeToggle.svelte';

  let {
    title,
    text,
    valid,
    submitLabel,
    onSubmit,
    children,
  }: {
    title: string;
    text: string;
    /** False if the link has expired or was used. */
    valid: boolean;
    submitLabel: string;
    onSubmit: () => Promise<void>;
    children: Snippet;
  } = $props();

  let submitting = $state(false);
  let error = $state('');

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (submitting) return;
    submitting = true;
    error = '';
    try {
      await onSubmit();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Something went wrong';
    } finally {
      submitting = false;
    }
  }
</script>

<svelte:head><title>{title}</title></svelte:head>

<div class="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-app)] p-4">
  <header class="fixed top-[calc(1rem+var(--safe-top))] right-[calc(1rem+var(--safe-right))]">
    <ThemeToggle />
  </header>

  <main
    class="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-7 shadow-lg"
  >
    <div class="mb-6 flex flex-col items-center text-center">
      <MatryoLogo size={42} />
      <h1 class="mt-3 text-xl font-bold tracking-tight text-[var(--text-primary)]">
        {valid ? title : 'This link no longer works'}
      </h1>
      <p class="mt-1 text-sm text-[var(--text-secondary)]">
        {valid
          ? text
          : 'It has expired or was already used. Ask an admin of this server for a new one.'}
      </p>
    </div>

    {#if valid}
      <form onsubmit={handleSubmit} class="space-y-4">
        {@render children()}
        {#if error}
          <p
            role="alert"
            class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {error}
          </p>
        {/if}
        <button
          type="submit"
          disabled={submitting}
          class="w-full cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {submitting ? 'Saving…' : submitLabel}
        </button>
      </form>
    {:else}
      <a
        href="/login"
        class="block text-center text-sm font-medium text-[var(--accent)] underline underline-offset-2"
      >
        Go to sign in
      </a>
    {/if}
  </main>
</div>
