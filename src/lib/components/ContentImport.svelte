<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { FileInput } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { boardHref } from '#lib/hrefs.js';
  import { parseImportFile, summarizeImport, type ParsedImport } from '#lib/import-files.js';
  import type { ImportResult } from '#lib/types.js';

  let {
    onImported,
  }: {
    onImported: () => Promise<void> | void;
  } = $props();

  let inputEl = $state<HTMLInputElement | null>(null);
  let pending = $state.raw<ParsedImport | null>(null);
  let done = $state.raw<(ImportResult & { title: string }) | null>(null);
  let skipExistingLinks = $state(false);
  let busy = $state(false);
  let error = $state('');

  let summary = $derived(pending && summarizeImport(pending.payload));
  let hasLinks = $derived((summary?.links ?? 0) > 0);

  async function readFile(e: Event & { currentTarget: HTMLInputElement }) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    error = '';
    done = null;
    pending = null;
    const input = e.currentTarget;
    try {
      pending = parseImportFile(await file.text());
      // Links on a Trello board can have labels and comments that would be missing then
      skipExistingLinks = pending.source === 'bookmarks';
    } catch (err) {
      error = err instanceof Error ? err.message : m.could_not_read_this_file();
    } finally {
      input.value = ''; // So the same file can be chosen again
    }
  }

  async function run() {
    if (!pending || busy) return;
    busy = true;
    error = '';
    const { board } = pending.payload;
    try {
      const result = await apiRequest<ImportResult>('/api/import/content', {
        method: 'POST',
        body: JSON.stringify({ board, skipExistingLinks: hasLinks && skipExistingLinks }),
      });
      done = { ...result, title: board.title };
      pending = null;
      await onImported();
    } catch (err) {
      error = err instanceof Error ? err.message : m.import_failed();
    } finally {
      busy = false;
    }
  }

  const buttonClass =
    'cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50';
</script>

<div class="space-y-3">
  <div>
    <h3 class="text-xs font-semibold text-[var(--text-primary)]">{m.from_other_apps()}</h3>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.add_a_trello_board_json_or_the()}
    </p>
  </div>
  <button
    type="button"
    disabled={busy}
    onclick={() => inputEl?.click()}
    class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)] disabled:opacity-50"
  >
    <FileInput class="h-3.5 w-3.5" />
    {m.import_from_trello_or_bookmarks()}
  </button>
  <input
    bind:this={inputEl}
    type="file"
    accept="application/json,.json,text/html,.html,.htm"
    aria-label={m.trello_or_bookmarks_file()}
    data-content-import
    class="hidden"
    onchange={readFile}
  />

  {#if pending}
    <div
      class="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]/60 p-3 text-xs leading-relaxed text-[var(--text-primary)]"
    >
      <p class="wrap-anywhere">
        <ParaglideMessage
          message={pending.source === 'trello'
            ? m.add_trello_board_question
            : m.add_bookmarks_question}
          inputs={{ title: pending.payload.board.title, contents: summary?.text ?? '' }}
        >
          {#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}
        </ParaglideMessage>
      </p>
      {#if pending.leftOut.length > 0}
        <p>
          {pending.source === 'trello' ? m.not_included() : m.left_out()}: {pending.leftOut.join(
            ', ',
          )}.
        </p>
      {/if}
      {#if hasLinks}
        <label class="flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            bind:checked={skipExistingLinks}
            class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
          />
          {m.leave_out_links_i_have_saved_already()}
        </label>
      {/if}
      <div class="flex items-center justify-end gap-2">
        <button type="button" disabled={busy} onclick={() => (pending = null)} class={buttonClass}>
          {m.cancel()}
        </button>
        <button
          type="button"
          disabled={busy}
          onclick={run}
          class="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {busy ? m.importing() : m.import()}
        </button>
      </div>
    </div>
  {/if}

  {#if error}
    <p
      role="alert"
      class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
    >
      {error}
    </p>
  {/if}
  <p role="status" class="text-xs text-[var(--text-primary)] empty:hidden">
    {#if done}
      {done.skippedLinks > 0
        ? m.added_entries_and_left_out_links({
            entries: m.count_entries({ count: done.entries }),
            count: done.skippedLinks,
          })
        : m.added_count_entries({ count: done.entries })}
      <a
        href={boardHref(done.boardId)}
        class="font-semibold text-[var(--accent)] underline underline-offset-2"
      >
        {m.open_title_quoted({ title: done.title })}
      </a>
    {/if}
  </p>
</div>
