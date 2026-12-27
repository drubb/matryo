<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { ThumbsUp } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { liveUpdates } from '#lib/live.js';
  import { personName } from '#lib/people.js';
  import type { EntryCounts, EntrySummary, Voter } from '#lib/types.js';
  import { canAddVotes, describeVotesLeft, type VotingState } from '#lib/voting.js';
  import VoteStepper from './VoteStepper.svelte';

  let {
    entry,
    voting,
    onChanged,
  }: {
    entry: Pick<EntrySummary, 'id' | 'title' | 'myVotes' | 'archivedAt'>;
    voting: VotingState;
    onChanged: (counts: EntryCounts) => void;
  } = $props();

  const uid = $props.id();
  let voters = $state.raw<Voter[] | null>(null);
  /** What the user has chosen here, which the board only learns afterwards. */
  let chosen = $state<number | null>(null);
  let busy = $state(false);
  let error = $state('');

  let path = $derived(`/api/entries/${encodeURIComponent(entry.id)}/votes`);
  let mine = $derived(chosen ?? entry.myVotes);
  let total = $derived(voters?.reduce((sum, { count }) => sum + count, 0) ?? 0);
  let canAdd = $derived(!entry.archivedAt && canAddVotes(voting));

  async function send(url: string, failure: string, count?: number) {
    error = '';
    try {
      const res = await apiRequest<{ voters: Voter[] }>(
        url,
        count === undefined ? {} : { method: 'PUT', body: JSON.stringify({ count }) },
      );
      if (url !== path) return;
      voters = res.voters;
      if (count !== undefined) chosen = count;
      const voteCount = voters.reduce((sum, v) => sum + v.count, 0);
      onChanged(count === undefined ? { voteCount } : { voteCount, myVotes: count });
    } catch (err) {
      error = err instanceof Error ? err.message : failure;
    }
  }

  $effect(() => {
    const url = path;
    void send(url, m.failed_to_load_the_votes());
    return liveUpdates.onDetails(entry.id, () => {
      void send(url, m.failed_to_load_the_votes());
    });
  });

  async function change(count: number) {
    if (busy) return;
    if (count > mine && !canAdd) {
      error = entry.archivedAt
        ? m.archived_entries_cannot_get_votes_sentence()
        : m.you_have_no_votes_left_on_this_board();
      return;
    }
    busy = true;
    await send(path, m.failed_to_change_your_vote(), count);
    busy = false;
  }
</script>

<section class="relative space-y-2" aria-labelledby={`${uid}-heading`}>
  <div class="flex flex-wrap items-baseline justify-between gap-x-3">
    <h2 id={`${uid}-heading`} class="text-xs font-medium text-[var(--text-secondary)]">
      {m.votes()}{total > 0 ? ` (${total})` : ''}
    </h2>
    {#if voting.limit !== null}
      <p class="text-xs text-[var(--text-secondary)]">{describeVotesLeft(voting)}</p>
    {/if}
  </div>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
    {#if voting.stackable}
      <VoteStepper count={mine} title={entry.title} {canAdd} onChange={change} />
    {:else}
      <button
        type="button"
        onclick={() => change(mine > 0 ? 0 : 1)}
        aria-pressed={mine > 0}
        title={mine > 0 ? m.take_back_your_vote() : m.vote_for_this_entry()}
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors {mine >
        0
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'}"
      >
        <ThumbsUp class="h-3.5 w-3.5" aria-hidden="true" />
        {m.vote()}
      </button>
    {/if}
    <p role="status" class="min-w-0 text-xs wrap-anywhere text-[var(--text-secondary)]">
      {voters === null
        ? ''
        : voters
            .map((v) => (v.count > 1 ? `${personName(v)} (${v.count})` : personName(v)))
            .join(', ') || m.no_votes_yet()}
    </p>
  </div>
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
</section>
