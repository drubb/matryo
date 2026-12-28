<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { onMount, tick } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import { Check, Copy, ExternalLink, Globe } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toIsoDate } from '#lib/due-date.js';
  import { parseTime } from '#lib/time.js';
  import type { PublicLinkState } from '#lib/types.js';

  /** Creates, shows, and revokes the public link of a board. Only for its owner. */
  let { boardId }: { boardId: string } = $props();

  const uid = $props.id();
  const today = toIsoDate(new Date());

  let current = $state.raw<PublicLinkState | null>(null);
  let lastDay = $state('');
  let allowVotes = $state(false);
  let busy = $state(false);
  let error = $state('');
  let copied = $state(false);
  let confirmingRevoke = $state(false);
  let addressEl = $state<HTMLInputElement | null>(null);
  let createEl = $state<HTMLButtonElement | null>(null);
  let cancelEl = $state<HTMLButtonElement | null>(null);
  let revokeEl = $state<HTMLButtonElement | null>(null);

  let path = $derived(`/api/boards/${encodeURIComponent(boardId)}/public-link`);
  let link = $derived(current?.link ?? null);
  let savedLastDay = $derived(link?.expiresAt ? toIsoDate(parseTime(link.expiresAt)) : '');
  let address = $derived(link ? location.origin + link.path : '');

  onMount(() => void run(async () => {}));

  async function run(change: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await change();
    } catch (err) {
      error = err instanceof Error ? err.message : m.something_went_wrong();
    }
    try {
      current = await apiRequest<PublicLinkState>(path);
      lastDay = savedLastDay;
      allowVotes = link?.allowVotes ?? false;
    } catch (err) {
      error ||= err instanceof Error ? err.message : m.failed_to_load();
    }
    busy = false;
  }

  const save = () =>
    run(async () => {
      await apiRequest(path, {
        method: 'PUT',
        body: JSON.stringify({
          // The link works until the chosen day ends here.
          expiresAt: lastDay ? new Date(`${lastDay}T23:59:59`).toISOString() : null,
          allowVotes,
        }),
      });
      await invalidateAll();
    });

  async function create() {
    lastDay = '';
    allowVotes = false;
    copied = false;
    await save();
    await tick();
    addressEl?.focus();
  }

  /** The question replaces its button, so the focus has to follow. */
  async function askToRevoke(ask: boolean) {
    confirmingRevoke = ask;
    await tick();
    const button = ask ? cancelEl : revokeEl;
    button?.focus();
    button?.scrollIntoView({ block: 'nearest' });
  }

  async function revoke() {
    confirmingRevoke = false;
    await run(async () => {
      await apiRequest(path, { method: 'DELETE' });
      await invalidateAll();
    });
    await tick();
    createEl?.focus();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      copied = true;
    } catch {
      error = m.could_not_copy_automatically_select_the_link();
    }
  }

  const buttonClass =
    'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50';
</script>

<section aria-labelledby={`${uid}-heading`} class="space-y-2 border-t border-[var(--border)] pt-4">
  <h2 id={`${uid}-heading`} class="text-sm font-semibold text-[var(--text-primary)]">
    {m.public_link()}
  </h2>
  <p class="text-xs text-[var(--text-secondary)]">
    {m.anyone_with_the_link_can_view_this()}
  </p>
  {#if current?.via}
    <p class="text-xs text-[var(--text-primary)]">
      {m.a_public_link_to_board_shows_this({ board: current.via })}
    </p>
  {/if}

  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}

  {#if link}
    {#if link.isExpired}
      <p class="text-xs text-[var(--danger)]">{m.the_public_link_has_expired()}</p>
    {/if}
    <div class="flex items-center gap-2">
      <input
        bind:this={addressEl}
        type="text"
        readonly
        value={address}
        aria-label={m.address_of_the_public_link()}
        onfocus={(e) => e.currentTarget.select()}
        class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
      />
      <button type="button" onclick={copy} class={buttonClass}>
        {#if copied}
          <Check class="h-3.5 w-3.5 text-[var(--accent)]" />
          {m.copied()}
        {:else}
          <Copy class="h-3.5 w-3.5" />
          {m.copy()}
        {/if}
      </button>
      <a
        href={link.path}
        target="_blank"
        rel="noopener noreferrer"
        title={m.open_the_public_link()}
        class={buttonClass}
      >
        <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
        <span class="sr-only">
          {m.open_the_public_link()}
          {m.opens_in_new_tab_in_brackets()}
        </span>
      </a>
    </div>
    <form
      class="flex flex-wrap items-end gap-2"
      onsubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="w-full">
        <label class="inline-flex items-center gap-2 text-sm text-[var(--text-primary)]">
          <input
            type="checkbox"
            bind:checked={allowVotes}
            disabled={busy}
            aria-describedby={`${uid}-votes`}
            class="h-3.5 w-3.5 shrink-0 rounded border-[var(--border)]"
          />
          {m.visitors_can_vote()}
        </label>
        <p id={`${uid}-votes`} class="mt-1 pl-5.5 text-xs text-[var(--text-secondary)]">
          {m.visitors_can_vote_where_voting_is_on()}
        </p>
      </div>
      <div>
        <label
          for={`${uid}-last-day`}
          class="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
        >
          {m.last_day_optional()}
        </label>
        <input
          id={`${uid}-last-day`}
          type="date"
          bind:value={lastDay}
          min={today}
          disabled={busy}
          class="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
        />
      </div>
      {#if lastDay !== savedLastDay || allowVotes !== link.allowVotes}
        <button type="submit" disabled={busy} class={buttonClass}>{m.save()}</button>
      {/if}
      {#if !confirmingRevoke}
        <button
          bind:this={revokeEl}
          type="button"
          disabled={busy}
          onclick={() => askToRevoke(true)}
          class="{buttonClass} ml-auto"
        >
          {m.revoke_public_link()}
        </button>
      {/if}
    </form>
    {#if confirmingRevoke}
      <div
        class="space-y-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)]/60 p-3"
      >
        <p class="text-xs text-[var(--text-primary)]">{m.the_link_stops_working_right_away()}</p>
        <div class="flex justify-end gap-2">
          <button
            bind:this={cancelEl}
            type="button"
            onclick={() => askToRevoke(false)}
            class={buttonClass}
          >
            {m.cancel()}
          </button>
          <button
            type="button"
            disabled={busy}
            onclick={revoke}
            class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
          >
            {m.revoke()}
          </button>
        </div>
      </div>
    {/if}
  {:else if current}
    <button bind:this={createEl} type="button" disabled={busy} onclick={create} class={buttonClass}>
      <Globe class="h-3.5 w-3.5" aria-hidden="true" />
      {m.create_public_link()}
    </button>
  {/if}
</section>
