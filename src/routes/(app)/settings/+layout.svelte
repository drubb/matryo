<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import type { Snippet } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { page } from '$app/state';
  import {
    ArrowLeftRight,
    Bell,
    DatabaseBackup,
    KeyRound,
    Palette,
    RotateCcw,
    UserRound,
    Users,
  } from '@lucide/svelte';
  import GitHubIcon from '#lib/components/GitHubIcon.svelte';
  import type { LayoutData } from './$types';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  const RELEASES_URL = 'https://github.com/drubb/matryo/releases';

  let scrollEl = $state<HTMLDivElement | null>(null);

  const SECTIONS = [
    { path: '/settings/appearance', label: m.appearance(), icon: Palette },
    { path: '/settings/notifications', label: m.notifications(), icon: Bell },
    { path: '/settings/account', label: m.account(), icon: UserRound },
    { path: '/settings/tokens', label: m.api_tokens(), icon: KeyRound },
    { path: '/settings/import-export', label: m.import_and_export(), icon: ArrowLeftRight },
    { path: '/settings/users', label: m.users(), icon: Users, for: 'admins' },
    {
      path: '/settings/backups',
      label: m.backups(),
      icon: DatabaseBackup,
      for: 'first-admin',
    },
    { path: '/settings/reset', label: m.reset(), icon: RotateCcw, for: 'first-admin' },
  ];

  let sections = $derived(
    SECTIONS.filter((s) => {
      if (s.for === 'admins') return data.user.role === 'admin';
      return s.for !== 'first-admin' || data.user.isFirstAdmin;
    }),
  );

  // The sections share this element, so its position would stay the same.
  afterNavigate(() => scrollEl?.scrollTo(0, 0));
</script>

{#snippet version()}
  <span>Matryo {data.version}</span>
  <a
    href={RELEASES_URL}
    target="_blank"
    rel="noopener noreferrer"
    title={m.releases_on_github()}
    class="rounded-lg p-1.5 transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
  >
    <GitHubIcon class="h-3.5 w-3.5" />
    <span class="sr-only">
      {m.releases_on_github()}
      {m.opens_in_new_tab_in_brackets()}
    </span>
  </a>
{/snippet}

<div bind:this={scrollEl} class="kanban-scroll h-full overflow-y-auto">
  <div class="mx-auto max-w-4xl px-5 pt-4 pb-10">
    <h1 class="text-xl font-bold tracking-tight text-[var(--text-primary)]">{m.settings()}</h1>
    <div class="mt-4 gap-8 lg:flex">
      <nav aria-label={m.settings()} class="shrink-0 lg:w-44">
        <ul class="flex flex-wrap gap-1 lg:flex-col">
          {#each sections as { path, label, icon: SectionIcon } (path)}
            {const isCurrent = $derived(page.url.pathname === path)}
            <li>
              <a
                href={path}
                aria-current={isCurrent ? 'page' : undefined}
                class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors {isCurrent
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'}"
              >
                <SectionIcon class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {label}
              </a>
            </li>
          {/each}
        </ul>
        <p
          class="mt-4 hidden items-center gap-1 px-2.5 text-xs text-[var(--text-secondary)] lg:flex"
        >
          {@render version()}
        </p>
      </nav>
      <div class="mt-5 max-w-2xl min-w-0 flex-1 lg:mt-0">
        {@render children()}
        <p class="mt-8 flex items-center gap-1 text-xs text-[var(--text-secondary)] lg:hidden">
          {@render version()}
        </p>
      </div>
    </div>
  </div>
</div>
