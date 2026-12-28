<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { apiRequest } from '#lib/api.js';
  import { liveUpdates } from '#lib/live.js';
  import { personName } from '#lib/people.js';
  import type { EntryCounts, EntrySummary, EntryVoters } from '#lib/types.js';
  import { canAddVotes, describeVotesLeft, type VotingState } from '#lib/voting.js';
  import VoteControl from './VoteControl.svelte';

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
  let loaded = $state.raw<EntryVoters | null>(null);
  /** What the user has chosen here, which the board only learns afterwards. */
  let chosen = $state<number | null>(null);
  let busy = $state(false);
  let error = $state('');

  let path = $derived(`/api/entries/${encodeURIComponent(entry.id)}/votes`);
  let mine = $derived(chosen ?? entry.myVotes);
  const countVotes = ({ voters, visitors }: EntryVoters) =>
    voters.reduce((sum, { count }) => sum + count, visitors.votes);

  let total = $derived(loaded ? countVotes(loaded) : 0);
  let names = $derived.by(() => {
    if (!loaded) return '';
    const { voters, visitors } = loaded;
    const withCount = (name: string, people: number, votes: number) =>
      votes > people ? `${name} (${votes})` : name;
    return (
      [
        ...voters.map((v) => withCount(personName(v), 1, v.count)),
        ...(visitors.people > 0
          ? [
              withCount(
                m.count_visitors({ count: visitors.people }),
                visitors.people,
                visitors.votes,
              ),
            ]
          : []),
      ].join(', ') || m.no_votes_yet()
    );
  });
  let canAdd = $derived(!entry.archivedAt && canAddVotes(voting));

  async function send(url: string, failure: string, count?: number) {
    error = '';
    try {
      const res = await apiRequest<EntryVoters>(
        url,
        count === undefined ? {} : { method: 'PUT', body: JSON.stringify({ count }) },
      );
      if (url !== path) return;
      loaded = res;
      if (count !== undefined) chosen = count;
      const voteCount = countVotes(res);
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
    <VoteControl
      count={mine}
      title={entry.title}
      stackable={voting.stackable}
      {canAdd}
      onChange={change}
    />
    <p role="status" class="min-w-0 text-xs wrap-anywhere text-[var(--text-secondary)]">
      {names}
    </p>
  </div>
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
</section>
