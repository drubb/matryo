<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { page } from '$app/state';
  import { ArrowLeft } from '@lucide/svelte';
  import MatryoLogo from '#lib/components/MatryoLogo.svelte';
</script>

<main
  class="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-app)] px-6 py-12 text-center"
>
  <div
    class="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-8 shadow-sm"
  >
    <div class="mx-auto mb-4 flex justify-center">
      <MatryoLogo size={36} />
    </div>
    <p class="text-sm font-semibold tracking-wider text-[var(--accent)] uppercase tabular-nums">
      {page.status}
    </p>
    <h1 class="mt-2 text-xl font-bold tracking-tight text-[var(--text-primary)]">
      {page.status === 404 ? m.page_not_found() : m.something_went_wrong()}
    </h1>
    <p class="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
      {page.error?.message || m.an_unexpected_error_occurred()}
    </p>
    <a
      href="/"
      class="mt-6 inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)]"
    >
      <ArrowLeft class="h-4 w-4" />
      {m.back_to_home()}
    </a>
  </div>
</main>
