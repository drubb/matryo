<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { page } from '$app/state';
  import MatryoLogo from '#lib/components/MatryoLogo.svelte';

  // Visitors have no account, so there is no link to the sign-in page as on other error pages.
  let isGone = $derived(page.status === 404);
  let title = $derived(isGone ? m.this_link_no_longer_works() : m.something_went_wrong());
</script>

<svelte:head><title>{title}</title></svelte:head>

<main
  class="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-app)] px-6 py-12 text-center"
>
  <div
    class="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-8 shadow-sm"
  >
    <div class="mb-4 flex justify-center"><MatryoLogo size={36} /></div>
    <h1 class="text-xl font-bold tracking-tight text-[var(--text-primary)]">{title}</h1>
    <p class="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
      {isGone
        ? m.the_public_link_was_revoked_or_the()
        : page.error?.message || m.an_unexpected_error_occurred()}
    </p>
  </div>
</main>
