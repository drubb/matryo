<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { tick } from 'svelte';
  import { Pencil, Trash2 } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { liveUpdates } from '#lib/live.js';
  import { formatTime, isoTime } from '#lib/time.js';
  import type { EntryComment } from '#lib/types.js';

  let {
    entryId,
    canWrite,
    hasUnsaved = $bindable(false),
    onCountChanged,
  }: {
    entryId: string;
    canWrite: boolean;
    /** True while text has been typed that was not sent yet. */
    hasUnsaved?: boolean;
    onCountChanged: (count: number) => void;
  } = $props();

  const uid = $props.id();
  let comments = $state.raw<EntryComment[] | null>(null);
  let draft = $state('');
  let editing = $state<{ id: string; body: string; original: string } | null>(null);
  let confirming = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');
  let announcement = $state('');
  let draftEl = $state<HTMLTextAreaElement | null>(null);

  let path = $derived(`/api/entries/${encodeURIComponent(entryId)}/comments`);

  $effect(() => {
    hasUnsaved = draft.trim() !== '' || (editing !== null && editing.body !== editing.original);
  });

  function show(next: EntryComment[]) {
    comments = next;
    onCountChanged(next.length);
  }

  async function load(url: string) {
    try {
      const res = await apiRequest<{ comments: EntryComment[] }>(url);
      if (url === path) show(res.comments);
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_load_the_comments();
    }
  }

  $effect(() => {
    const url = path;
    void load(url);
    return liveUpdates.onDetails(entryId, () => void load(url));
  });

  /** The buttons that had the focus are gone when editing or a question ends. */
  async function backTo(button: 'edit' | 'delete', id: string) {
    editing = null;
    confirming = null;
    await tick();
    document.getElementById(`${uid}-${button}-${id}`)?.focus();
  }

  async function run(change: () => Promise<void>, failure: string) {
    busy = true;
    error = '';
    try {
      await change();
    } catch (err) {
      error = err instanceof Error ? err.message : failure;
      throw err;
    } finally {
      busy = false;
    }
  }

  async function sendDraft() {
    const body = draft.trim();
    if (!body) return;
    await run(async () => {
      const added = await apiRequest<EntryComment>(path, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      draft = '';
      // An update from the server may have brought it in already
      show([...(comments ?? []).filter((c) => c.id !== added.id), added]);
      announcement = m.comment_added();
    }, m.failed_to_add_the_comment());
  }

  async function saveEdit() {
    if (!editing) return;
    const { id, body, original } = editing;
    if (body === original) return backTo('edit', id);
    await run(async () => {
      const changed = await apiRequest<EntryComment>(`${path}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ body }),
      });
      show((comments ?? []).map((c) => (c.id === id ? changed : c)));
      announcement = m.comment_saved();
      await backTo('edit', id);
    }, m.failed_to_save_the_comment());
  }

  async function remove(id: string) {
    await run(async () => {
      await apiRequest(`${path}/${id}`, { method: 'DELETE' });
      show((comments ?? []).filter((c) => c.id !== id));
      confirming = null;
      announcement = m.comment_deleted();
      draftEl?.focus();
    }, m.failed_to_delete_the_comment());
  }

  /** Sends what has been typed. Used when the dialog around the comments is saved. */
  export async function saveUnsaved(): Promise<void> {
    await saveEdit();
    await sendDraft();
  }

  /** The error is shown here already. */
  const ignore = () => {};

  function sendOnShortcut(e: KeyboardEvent, send: () => Promise<void>) {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (!busy) send().catch(ignore);
  }

  const focusEnd = (el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  };

  const fieldClass =
    'w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const buttonClass =
    'cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50';
  const iconClass =
    'cursor-pointer rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]';
</script>

<!-- Positioned, so the hidden status text cannot make the dialog around it scroll. -->
<section aria-labelledby={`${uid}-heading`} class="relative">
  <h2 id={`${uid}-heading`} class="mb-1.5 text-xs font-medium text-[var(--text-secondary)]">
    {m.comments()}{comments?.length ? ` (${comments.length})` : ''}
  </h2>
  {#if comments?.length}
    <ul class="mb-3 space-y-2">
      {#each comments as comment (comment.id)}
        <li class="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2">
          <div class="flex min-h-6 items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span class="truncate font-semibold text-[var(--text-primary)]">{comment.author}</span>
            <time datetime={isoTime(comment.createdAt)} class="shrink-0">
              {formatTime(comment.createdAt)}{comment.isEdited ? ` ${m.edited_in_brackets()}` : ''}
            </time>
            <span class="ml-auto flex shrink-0 items-center gap-1">
              {#if confirming === comment.id}
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => backTo('delete', comment.id)}
                  class={buttonClass}
                >
                  {m.keep()}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  {@attach (el) => el.focus()}
                  onclick={() => remove(comment.id).catch(ignore)}
                  class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
                >
                  {m.delete_for_good()}
                </button>
              {:else if editing?.id !== comment.id}
                {#if comment.canEdit}
                  <button
                    id={`${uid}-edit-${comment.id}`}
                    type="button"
                    onclick={() =>
                      (editing = { id: comment.id, body: comment.body, original: comment.body })}
                    aria-label={m.edit_comment()}
                    title={m.edit_comment()}
                    class={iconClass}
                  >
                    <Pencil class="h-3.5 w-3.5" />
                  </button>
                {/if}
                {#if comment.canDelete}
                  <button
                    id={`${uid}-delete-${comment.id}`}
                    type="button"
                    onclick={() => (confirming = comment.id)}
                    aria-label={m.delete_comment_by_author({ author: comment.author })}
                    title={m.delete_comment()}
                    class={iconClass}
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </button>
                {/if}
              {/if}
            </span>
          </div>
          {#if editing?.id === comment.id}
            <textarea
              rows="3"
              maxlength="5000"
              aria-label={m.comment_text()}
              bind:value={editing.body}
              onkeydown={(e) => {
                if (e.key === 'Escape') {
                  // Ends editing only, not the dialog around it
                  e.preventDefault();
                  e.stopPropagation();
                  void backTo('edit', comment.id);
                } else sendOnShortcut(e, saveEdit);
              }}
              {@attach focusEnd}
              class="{fieldClass} mt-1"></textarea>
            <div class="mt-1.5 flex justify-end gap-2">
              <button type="button" onclick={() => backTo('edit', comment.id)} class={buttonClass}>
                {m.cancel()}
              </button>
              <button
                type="button"
                disabled={busy || !editing.body.trim()}
                onclick={() => saveEdit().catch(ignore)}
                class={buttonClass}
              >
                {m.save_comment()}
              </button>
            </div>
          {:else}
            <p
              class="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-[var(--text-primary)]"
            >
              {comment.body}
            </p>
          {/if}
        </li>
      {/each}
    </ul>
  {:else if comments && !canWrite}
    <p class="text-sm text-[var(--text-secondary)]">{m.no_comments()}</p>
  {/if}
  {#if canWrite}
    <textarea
      bind:this={draftEl}
      rows="2"
      maxlength="5000"
      placeholder={m.write_a_comment()}
      aria-label={m.new_comment()}
      bind:value={draft}
      onkeydown={(e) => sendOnShortcut(e, sendDraft)}
      class={fieldClass}></textarea>
    <div class="mt-1.5 flex justify-end">
      <button
        type="button"
        disabled={busy || !draft.trim()}
        onclick={() => sendDraft().catch(ignore)}
        class={buttonClass}
      >
        {m.add_comment()}
      </button>
    </div>
  {/if}
  {#if error}
    <p role="alert" class="mt-1.5 text-xs text-[var(--danger)]">{error}</p>
  {/if}
  <p class="sr-only" role="status">{announcement}</p>
</section>
