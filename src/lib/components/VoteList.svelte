<script lang="ts">
  import { ThumbsUp } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { liveUpdates } from '#lib/live.js';
  import { personName } from '#lib/people.js';
  import type { EntryCounts, Person } from '#lib/types.js';

  let {
    entryId,
    hasVoted,
    onChanged,
  }: {
    entryId: string;
    /** Whether the user has voted, as far as the board knows. */
    hasVoted: boolean;
    onChanged: (counts: EntryCounts) => void;
  } = $props();

  const uid = $props.id();
  let voters = $state.raw<Person[] | null>(null);
  /** What the user has chosen here, which the board only learns afterwards. */
  let chosen = $state<boolean | null>(null);
  let busy = $state(false);
  let error = $state('');

  let path = $derived(`/api/entries/${encodeURIComponent(entryId)}/votes`);
  let isPressed = $derived(chosen ?? hasVoted);

  async function send(method: 'GET' | 'PUT' | 'DELETE', url: string, failure: string) {
    error = '';
    try {
      const res = await apiRequest<{ voters: Person[] }>(url, { method });
      if (url !== path) return;
      voters = res.voters;
      if (method !== 'GET') {
        chosen = method === 'PUT';
        onChanged({ voteCount: voters.length, hasVoted: chosen });
      } else {
        onChanged({ voteCount: voters.length });
      }
    } catch (err) {
      error = err instanceof Error ? err.message : failure;
    }
  }

  $effect(() => {
    const url = path;
    void send('GET', url, 'Failed to load the votes');
    return liveUpdates.onDetails(entryId, () => {
      void send('GET', url, 'Failed to load the votes');
    });
  });

  async function toggle() {
    if (busy) return;
    busy = true;
    await send(isPressed ? 'DELETE' : 'PUT', path, 'Failed to change your vote');
    busy = false;
  }
</script>

<section class="relative space-y-2" aria-labelledby={`${uid}-heading`}>
  <h2 id={`${uid}-heading`} class="text-xs font-medium text-[var(--text-secondary)]">
    Votes{voters?.length ? ` (${voters.length})` : ''}
  </h2>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
    <button
      type="button"
      onclick={toggle}
      aria-pressed={isPressed}
      title={isPressed ? 'Take back your vote' : 'Vote for this entry'}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors {isPressed
        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
        : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'}"
    >
      <ThumbsUp class="h-3.5 w-3.5" aria-hidden="true" />
      Vote
    </button>
    <p role="status" class="min-w-0 text-xs wrap-anywhere text-[var(--text-secondary)]">
      {voters === null ? '' : voters.map(personName).join(', ') || 'No votes yet'}
    </p>
  </div>
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
</section>
