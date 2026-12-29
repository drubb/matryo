<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { invalidateAll } from '$app/navigation';
  import { ExternalLink } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';

  let { apiKey }: { apiKey: string | null } = $props();

  const uid = $props.id();
  let value = $state('');
  let busy = $state(false);
  let error = $state('');
  let status = $state('');

  async function save(key: string | null) {
    if (busy) return;
    busy = true;
    error = '';
    status = '';
    try {
      await apiRequest('/api/admin/trello-key', { method: 'PUT', body: JSON.stringify({ key }) });
      value = '';
      status = key ? m.the_api_key_was_saved() : m.the_api_key_was_removed();
      await invalidateAll();
    } catch (err) {
      error = err instanceof Error ? err.message : m.request_failed({ status: 0 });
    } finally {
      busy = false;
    }
  }

  const buttonClass =
    'shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50';
</script>

<div class="space-y-2">
  <h3 class="text-xs font-semibold text-[var(--text-primary)]">{m.api_key_for_trello()}</h3>
  <p class="text-xs text-[var(--text-secondary)]">
    {apiKey ? m.everyone_here_can_import_from_trello() : m.direct_import_needs_an_api_key()}
  </p>
  {#if apiKey}
    <div class="flex flex-wrap items-center gap-2">
      <code
        class="rounded bg-[var(--bg-muted)] px-1.5 py-1 font-mono text-xs wrap-anywhere text-[var(--text-primary)]"
      >
        {apiKey}
      </code>
      <button type="button" disabled={busy} onclick={() => save(null)} class={buttonClass}>
        {m.remove_api_key()}
      </button>
    </div>
  {:else}
    <ol class="list-decimal space-y-0.5 pl-4 text-xs text-[var(--text-secondary)]">
      <li>
        <a
          href="https://trello.com/apps/admin"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 font-semibold text-[var(--accent)] underline underline-offset-2"
        >
          {m.create_a_power_up_at_trello()}
          <span class="sr-only">{m.opens_in_new_tab_in_brackets()}</span>
          <ExternalLink class="h-3 w-3" />
        </a>
      </li>
      <li>{m.generate_an_api_key_in_trello_auth()}</li>
      <li>{m.copy_the_api_key_not_the_secret()}</li>
    </ol>
    <form
      class="flex gap-2"
      onsubmit={(e) => {
        e.preventDefault();
        void save(value);
      }}
    >
      <input
        id="{uid}-key"
        aria-label={m.api_key_for_trello()}
        bind:value
        disabled={busy}
        required
        autocomplete="off"
        spellcheck="false"
        class="w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-sm text-[var(--text-primary)]"
      />
      <button type="submit" disabled={busy} class={buttonClass}>{m.save()}</button>
    </form>
  {/if}
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
  <p role="status" class="text-xs text-[var(--text-primary)] empty:hidden">{status}</p>
</div>
