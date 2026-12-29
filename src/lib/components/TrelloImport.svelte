<script module lang="ts">
  /** Kept while the page is open, so that several boards need the token only once. */
  export interface TrelloSession {
    /** Must never be stored. */
    token: string;
    boards: TrelloBoardSummary[];
    /** The board to offer first. */
    boardId: string;
  }
</script>

<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { ExternalLink } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import { ApiError, apiRequest } from '#lib/api.js';
  import type { ParsedImport } from '#lib/import-files.js';
  import { readTrelloBoard } from '#lib/trello-board.js';
  import type { TrelloBoardSummary } from '#lib/types.js';

  let {
    apiKey,
    session = $bindable(),
    onRead,
    onCancel,
  }: {
    apiKey: string;
    session: TrelloSession | null;
    onRead: (parsed: ParsedImport) => void;
    onCancel: () => void;
  } = $props();

  const uid = $props.id();
  let token = $state(untrack(() => session?.token ?? ''));
  let boardId = $state(untrack(() => session?.boardId ?? ''));
  let boards = $derived(session?.boards ?? null);
  let busy = $state(false);
  let error = $state('');
  let progress = $state.raw<{ cards: number; comments: number } | null>(null);

  let tokenHref = $derived(
    `https://trello.com/1/authorize?${new URLSearchParams({
      expiration: '1day',
      scope: 'read',
      response_type: 'token',
      key: apiKey,
    })}`,
  );

  const post = <T,>(path: string, body: object) =>
    apiRequest<T>(`/api/import/trello/${path}`, {
      method: 'POST',
      body: JSON.stringify({ token, ...body }),
    });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      if (boards) {
        const parsed = await readTrelloBoard(post, boardId, (read) => (progress = read));
        const next = boards[boards.findIndex((b) => b.id === boardId) + 1] ?? boards[0];
        session = { token, boards, boardId: next.id };
        onRead(parsed);
      } else {
        const found = (await post<{ boards: TrelloBoardSummary[] }>('boards', {})).boards;
        if (found.length === 0) throw new Error(m.this_token_can_read_no_boards());
        boardId = found[0].id;
        session = { token, boards: found, boardId };
      }
    } catch (err) {
      error = err instanceof Error ? err.message : m.import_failed();
      // The token has expired in the meantime
      if (session && err instanceof ApiError && err.status === 403) forgetToken();
    } finally {
      busy = false;
      progress = null;
    }
  }

  function forgetToken() {
    session = null;
    token = '';
  }

  const fieldClass =
    'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm text-[var(--text-primary)]';
</script>

<form
  onsubmit={submit}
  class="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]/60 p-3 text-xs leading-relaxed text-[var(--text-primary)]"
>
  {#if boards}
    <label for="{uid}-board" class="block font-medium">{m.trello_board()}</label>
    <select id="{uid}-board" bind:value={boardId} disabled={busy} class={fieldClass}>
      {#each boards as board (board.id)}
        <option value={board.id}>{board.name}</option>
      {/each}
    </select>
  {:else}
    <p>{m.trello_creates_a_token_that_can_read()}</p>
    <a
      href={tokenHref}
      target="_blank"
      rel="noopener noreferrer"
      class="inline-flex items-center gap-1 font-semibold text-[var(--accent)] underline underline-offset-2"
    >
      {m.create_a_token_at_trello()}
      <span class="sr-only">{m.opens_in_new_tab_in_brackets()}</span>
      <ExternalLink class="h-3 w-3" />
    </a>
    <label for="{uid}-token" class="block font-medium">{m.token_from_trello()}</label>
    <input
      id="{uid}-token"
      type="password"
      bind:value={token}
      disabled={busy}
      required
      autocomplete="off"
      spellcheck="false"
      class={fieldClass}
    />
  {/if}
  <p role="status" class="empty:hidden">
    {#if progress}{m.read_from_trello_so_far(progress)}{/if}
  </p>
  {#if error}
    <p role="alert" class="text-[var(--danger)]">{error}</p>
  {/if}
  <div class="flex flex-wrap items-center justify-end gap-2">
    {#if boards}
      <button
        type="button"
        disabled={busy}
        onclick={() => {
          error = '';
          forgetToken();
        }}
        class="mr-auto cursor-pointer text-xs font-medium text-[var(--accent)] underline underline-offset-2 disabled:opacity-50"
      >
        {m.use_another_token()}
      </button>
    {/if}
    <button
      type="button"
      disabled={busy}
      onclick={onCancel}
      class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
    >
      {m.cancel()}
    </button>
    <button
      type="submit"
      disabled={busy}
      class="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
    >
      {busy ? m.loading() : boards ? m.read_board() : m.show_boards()}
    </button>
  </div>
</form>
