<script lang="ts">
  import { ThumbsUp } from '@lucide/svelte';
  import type { BoardVoting } from '#lib/types.js';
  import { MAX_VOTES } from '#lib/voting.js';
  import Modal from './Modal.svelte';

  let {
    open,
    voting,
    onSave,
    onReset,
    onClose,
  }: {
    open: boolean;
    voting: BoardVoting;
    onSave: (voting: BoardVoting) => Promise<void>;
    onReset: () => void;
    onClose: () => void;
  } = $props();

  const uid = $props.id();
  let enabled = $state(false);
  let limited = $state(false);
  let limit = $state<number | null>(5);
  let stackable = $state(false);
  let saving = $state(false);
  let error = $state('');

  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      enabled = voting.enabled;
      limited = voting.limit !== null;
      limit = voting.limit ?? 5;
      stackable = voting.stackable;
      saving = false;
      error = '';
    }
    wasOpen = open;
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    saving = true;
    error = '';
    try {
      await onSave({ enabled, limit: limited ? limit : null, stackable: limited && stackable });
      onClose();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save';
    }
    saving = false;
  }

  const labelClass =
    'inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)]';
  const hintClass = 'mt-1 pl-5.5 text-xs text-[var(--text-secondary)]';
  const checkboxClass = 'h-3.5 w-3.5 shrink-0 rounded border-[var(--border)]';
</script>

<Modal {open} title="Voting" {onClose}>
  {#snippet icon()}<ThumbsUp class="h-4 w-4" />{/snippet}
  <form onsubmit={submit}>
    <div class="space-y-4 px-6 py-5">
      <div>
        <label class={labelClass}>
          <input
            type="checkbox"
            bind:checked={enabled}
            aria-describedby={`${uid}-enabled`}
            class={checkboxClass}
          />
          Allow votes on this board
        </label>
        <p id={`${uid}-enabled`} class={hintClass}>
          Everyone who can open the board can vote for the cards and links on it, and can see who
          voted. Boards inside it have their own settings.
        </p>
      </div>

      {#if enabled}
        <div>
          <label class={labelClass}>
            <input
              type="checkbox"
              bind:checked={limited}
              aria-describedby={`${uid}-limited`}
              class={checkboxClass}
            />
            Limit the votes of each person
          </label>
          <p id={`${uid}-limited`} class={hintClass}>
            Votes on archived entries do not count. If you lower the limit, existing votes stay.
          </p>
        </div>
        {#if limited}
          <div class="space-y-4 pl-5.5">
            <div class="flex items-center gap-2">
              <label for={`${uid}-limit`} class="text-sm text-[var(--text-primary)]">
                Votes for each person
              </label>
              <input
                id={`${uid}-limit`}
                type="number"
                inputmode="numeric"
                min="1"
                max={MAX_VOTES}
                step="1"
                required
                bind:value={limit}
                class="w-20 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-1.5 text-sm text-[var(--text-primary)] tabular-nums focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label class={labelClass}>
                <input
                  type="checkbox"
                  bind:checked={stackable}
                  aria-describedby={`${uid}-stackable`}
                  class={checkboxClass}
                />
                Allow several votes for one entry
              </label>
              <p id={`${uid}-stackable`} class={hintClass}>
                For example two votes for one card, and one for each of three others.
              </p>
            </div>
          </div>
        {/if}
      {/if}

      {#if error}
        <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
      {/if}
    </div>

    <div
      class="flex flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
    >
      {#if voting.enabled}
        <button
          type="button"
          onclick={onReset}
          class="cursor-pointer rounded-lg px-2 py-1.5 text-sm font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)]"
        >
          Remove all votes
        </button>
      {/if}
      <div class="ml-auto flex gap-2">
        <button
          type="button"
          onclick={onClose}
          class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          Save
        </button>
      </div>
    </div>
  </form>
</Modal>
