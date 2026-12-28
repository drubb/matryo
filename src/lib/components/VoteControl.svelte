<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { ThumbsUp } from '@lucide/svelte';
  import VoteStepper from './VoteStepper.svelte';

  /** Votes for an entry in its dialog, with a button or, for several votes, with a stepper. */
  let {
    count,
    title,
    stackable,
    canAdd,
    onChange,
  }: {
    /** Votes from the person at the screen. */
    count: number;
    /** Title of the entry. */
    title: string;
    stackable: boolean;
    canAdd: boolean;
    /** Also called without votes left, so that the reason can be shown. */
    onChange: (count: number) => void;
  } = $props();
</script>

{#if stackable}
  <VoteStepper {count} {title} {canAdd} {onChange} />
{:else}
  <button
    type="button"
    onclick={() => onChange(count > 0 ? 0 : 1)}
    aria-pressed={count > 0}
    title={count > 0 ? m.take_back_your_vote() : m.vote_for_this_entry()}
    class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors {count >
    0
      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
      : 'border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)]'}"
  >
    <ThumbsUp class="h-3.5 w-3.5" aria-hidden="true" />
    {m.vote()}
  </button>
{/if}
