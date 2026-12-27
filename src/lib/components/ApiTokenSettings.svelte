<script lang="ts">
  import { onMount } from 'svelte';
  import { Check, Copy, KeyRound, Trash2 } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toIsoDate } from '#lib/due-date.js';
  import { formatDay } from '#lib/time.js';
  import type { ApiToken, ApiTokenScope } from '#lib/types.js';

  let { tokens = $bindable(), hasOtherUsers }: { tokens: ApiToken[]; hasOtherUsers: boolean } =
    $props();

  const SCOPES: Array<{ value: ApiTokenScope; label: string; hint: string }> = [
    {
      value: 'extension',
      label: 'Browser extension',
      hint: 'Can open your boards, and add and change cards and links.',
    },
    {
      value: 'read',
      label: 'Read only',
      hint: 'Can read everything on your boards, including shared ones, and export your data. A good choice for AI assistants.',
    },
    {
      value: 'write',
      label: 'Read and write',
      hint: 'Can also change and delete boards and everything on them. Cannot share boards or empty the trash.',
    },
    {
      value: 'calendar',
      label: 'Calendar feed',
      hint: 'Creates an address that shows everything with a due date in a calendar app, and nothing else.',
    },
  ];
  const today = toIsoDate(new Date());

  let name = $state('');
  let scope = $state<ApiTokenScope>('extension');
  let expiryDate = $state('');
  let busy = $state(false);
  let error = $state('');
  let created = $state.raw<(ApiToken & { token: string }) | null>(null);
  /** For a new calendar feed, whether shared boards only add what is assigned to the user. */
  let onlyAssigned = $state(false);
  let copied = $state(false);
  let revoking = $state<string | null>(null);

  // Tokens can also be revoked by changing the password in the form above.
  let shownToken = $derived(tokens.some((t) => t.id === created?.id) ? created : null);
  let isCalendar = $derived(shownToken?.scope === 'calendar');
  /** What to copy, which is the address for calendars. */
  let secret = $derived.by(() => {
    if (!shownToken || !isCalendar) return shownToken?.token ?? '';
    const query = onlyAssigned ? '?shared=assigned' : '';
    return `${location.origin}/api/calendar/${shownToken.token}.ics${query}`;
  });
  let hint = $derived(SCOPES.find((s) => s.value === scope)!.hint);

  onMount(() => void run(load));

  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await action();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Something went wrong';
    } finally {
      busy = false;
    }
  }

  async function load() {
    tokens = (await apiRequest<{ tokens: ApiToken[] }>('/api/auth/tokens')).tokens;
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    void run(async () => {
      created = await apiRequest<ApiToken & { token: string }>('/api/auth/tokens', {
        method: 'POST',
        body: JSON.stringify({
          name,
          scope,
          // The token works until the chosen day ends here.
          expiresAt: expiryDate ? new Date(`${expiryDate}T23:59:59`).toISOString() : null,
        }),
      });
      copied = false;
      onlyAssigned = false;
      name = '';
      expiryDate = '';
      await load();
    });
  }

  const revoke = (token: ApiToken) =>
    run(async () => {
      revoking = null;
      await apiRequest(`/api/auth/tokens/${encodeURIComponent(token.id)}`, { method: 'DELETE' });
      await load();
    });

  async function copy() {
    if (!shownToken) return;
    try {
      await navigator.clipboard.writeText(secret);
      copied = true;
    } catch {
      error = 'Could not copy automatically. Select the text and copy it manually.';
    }
  }

  function describe(token: ApiToken): string {
    const { label } = SCOPES.find((s) => s.value === token.scope)!;
    const expiry = token.isExpired ? 'expired' : 'expires';
    return [
      label,
      `created ${formatDay(token.createdAt)}`,
      ...(token.expiresAt ? [`${expiry} ${formatDay(token.expiresAt)}`] : []),
      token.lastUsedAt ? `last used ${formatDay(token.lastUsedAt)}` : 'never used',
    ].join(' · ');
  }

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const labelClass = 'mb-1.5 block text-xs font-medium text-[var(--text-secondary)]';
  const buttonClass =
    'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]';
</script>

<section class="space-y-3 border-t border-[var(--border)] pt-5">
  <div>
    <h2 class="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
      <span class="inline-flex shrink-0 text-[var(--accent)]" title="API tokens">
        <KeyRound class="h-4 w-4" aria-hidden="true" />
      </span>
      API tokens
    </h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      The browser extension, scripts, AI assistants, and calendar apps use a token instead of your
      password. Create one for each, so you can revoke it without affecting the others.
    </p>
  </div>

  {#if shownToken}
    <div
      class="space-y-2 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent-soft)]/40 p-3"
    >
      <label for="created-api-token" class="block text-xs font-medium text-[var(--text-primary)]">
        {isCalendar ? 'Address of the calendar' : 'New token'} “{shownToken.name}”. Copy it now, it
        is not shown again.
      </label>
      <div class="flex items-center gap-2">
        <input
          id="created-api-token"
          type="text"
          readonly
          value={secret}
          onfocus={(e) => e.currentTarget.select()}
          class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
        />
        <button type="button" onclick={copy} class={buttonClass}>
          {#if copied}
            <Check class="h-3.5 w-3.5 text-[var(--accent)]" />
            Copied
          {:else}
            <Copy class="h-3.5 w-3.5" />
            Copy
          {/if}
        </button>
      </div>
      {#if isCalendar}
        {#if hasOtherUsers}
          <label class="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)]">
            <input
              type="checkbox"
              bind:checked={onlyAssigned}
              onchange={() => (copied = false)}
              class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
            />
            On shared boards, only include what is assigned to me
          </label>
        {/if}
        <p class="text-xs text-[var(--text-secondary)]">
          Subscribe to this address in your calendar app. Everyone who knows it can see your due
          dates, so keep it to yourself.
        </p>
      {/if}
    </div>
  {/if}

  {#if tokens.length > 0}
    <ul aria-label="API tokens" class="space-y-2">
      {#each tokens as token (token.id)}
        <li class="rounded-lg border border-[var(--border)] px-3 py-2">
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium break-words text-[var(--text-primary)]">{token.name}</p>
              <p
                class="text-xs {token.isExpired
                  ? 'text-[var(--danger)]'
                  : 'text-[var(--text-secondary)]'}"
              >
                {describe(token)}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onclick={() => (revoking = token.id)}
              aria-label={`Revoke token ${token.name}`}
              title="Revoke token"
              class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>
          {#if revoking === token.id}
            <div
              class="mt-2 space-y-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)]/60 p-3"
            >
              <p class="text-xs text-[var(--text-primary)]">
                Revoke <strong>{token.name}</strong>? Whatever uses this token loses access right
                away.
              </p>
              <div class="flex justify-end gap-2">
                <button type="button" onclick={() => (revoking = null)} class={buttonClass}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => revoke(token)}
                  class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90"
                >
                  Revoke
                </button>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form onsubmit={create} class="space-y-3">
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="sm:col-span-2">
        <label for="api-token-name" class={labelClass}>Name</label>
        <input
          id="api-token-name"
          type="text"
          bind:value={name}
          required
          maxlength="60"
          autocomplete="off"
          placeholder="Where you use it, such as Chrome at work"
          class="{fieldClass} w-full"
        />
      </div>
      <div>
        <label for="api-token-scope" class={labelClass}>Access</label>
        <select
          id="api-token-scope"
          bind:value={scope}
          aria-describedby="api-token-scope-hint"
          class="{fieldClass} w-full"
        >
          {#each SCOPES as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </div>
      <div>
        <label for="api-token-expiry" class={labelClass}>Last day (optional)</label>
        <input
          id="api-token-expiry"
          type="date"
          bind:value={expiryDate}
          min={today}
          class="{fieldClass} w-full"
        />
      </div>
    </div>
    <p id="api-token-scope-hint" class="text-xs text-[var(--text-secondary)]">{hint}</p>

    {#if error}
      <p
        role="alert"
        class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
      >
        {error}
      </p>
    {/if}

    <div class="flex justify-end">
      <button
        type="submit"
        disabled={busy || !name.trim()}
        class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
      >
        Create token
      </button>
    </div>
  </form>
</section>
