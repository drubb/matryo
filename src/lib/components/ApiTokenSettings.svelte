<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { onMount } from 'svelte';
  import { Check, Copy, Trash2 } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toIsoDate } from '#lib/due-date.js';
  import { formatDay } from '#lib/time.js';
  import type { ApiToken, ApiTokenScope } from '#lib/types.js';

  let { hasOtherUsers }: { hasOtherUsers: boolean } = $props();

  const SCOPES: Array<{ value: ApiTokenScope; label: string; hint: string }> = [
    {
      value: 'extension',
      label: m.browser_extension(),
      hint: m.can_open_your_boards_and_add_and(),
    },
    {
      value: 'read',
      label: m.read_only(),
      hint: m.can_read_everything_on_your_boards_including(),
    },
    {
      value: 'write',
      label: m.read_and_write(),
      hint: m.can_also_change_and_delete_boards_and(),
    },
    {
      value: 'calendar',
      label: m.calendar_feed(),
      hint: m.creates_an_address_that_shows_everything_with(),
    },
  ];
  const today = toIsoDate(new Date());

  let tokens = $state.raw<ApiToken[]>([]);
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

  // Gone once the token is revoked, and after leaving the page.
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
      error = err instanceof Error ? err.message : m.something_went_wrong();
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
      error = m.could_not_copy_automatically_select_the_text();
    }
  }

  function describe(token: ApiToken): string {
    const { label } = SCOPES.find((s) => s.value === token.scope)!;
    return [
      label,
      m.created_day({ day: formatDay(token.createdAt) }),
      ...(token.expiresAt
        ? [
            token.isExpired
              ? m.expired_day({ day: formatDay(token.expiresAt) })
              : m.expires_day({ day: formatDay(token.expiresAt) }),
          ]
        : []),
      token.lastUsedAt ? m.last_used_day({ day: formatDay(token.lastUsedAt) }) : m.never_used(),
    ].join(' · ');
  }

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const labelClass = 'mb-1.5 block text-xs font-medium text-[var(--text-secondary)]';
  const buttonClass =
    'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]';
</script>

<section class="space-y-3">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.api_tokens()}</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.the_browser_extension_scripts_ai_assistants_and()}
    </p>
  </div>

  {#if shownToken}
    <div
      class="space-y-2 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent-soft)]/40 p-3"
    >
      <label for="created-api-token" class="block text-xs font-medium text-[var(--text-primary)]">
        {isCalendar
          ? m.address_of_calendar_copy_now({ name: shownToken.name })
          : m.new_token_copy_now({ name: shownToken.name })}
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
            {m.copied()}
          {:else}
            <Copy class="h-3.5 w-3.5" />
            {m.copy()}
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
            {m.on_shared_boards_only_include_what_is()}
          </label>
        {/if}
        <p class="text-xs text-[var(--text-secondary)]">
          {m.subscribe_to_this_address_in_your_calendar()}
        </p>
      {/if}
    </div>
  {/if}

  {#if tokens.length > 0}
    <ul aria-label={m.api_tokens()} class="space-y-2">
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
              aria-label={m.revoke_token_name({ name: token.name })}
              title={m.revoke_token()}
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
                <ParaglideMessage
                  message={m.revoke_name_whatever_uses_this_token_loses}
                  inputs={{ name: token.name }}
                >
                  {#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}
                </ParaglideMessage>
              </p>
              <div class="flex justify-end gap-2">
                <button type="button" onclick={() => (revoking = null)} class={buttonClass}>
                  {m.cancel()}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => revoke(token)}
                  class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90"
                >
                  {m.revoke()}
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
        <label for="api-token-name" class={labelClass}>{m.name()}</label>
        <input
          id="api-token-name"
          type="text"
          bind:value={name}
          required
          maxlength="60"
          autocomplete="off"
          placeholder={m.where_you_use_it_such_as_chrome()}
          class="{fieldClass} w-full"
        />
      </div>
      <div>
        <label for="api-token-scope" class={labelClass}>{m.access()}</label>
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
        <label for="api-token-expiry" class={labelClass}>{m.last_day_optional()}</label>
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
        {m.create_token()}
      </button>
    </div>
  </form>
</section>
