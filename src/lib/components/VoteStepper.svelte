<script lang="ts">
  import { Minus, Plus, ThumbsUp } from '@lucide/svelte';

  /** For boards where an entry can get several votes from the same person. */
  let {
    count,
    title,
    canAdd,
    onChange,
  }: {
    /** Votes from the user. */
    count: number;
    /** Title of the entry. */
    title: string;
    canAdd: boolean;
    /** Also called without votes left, so that the reason can be shown. */
    onChange: (count: number) => void;
  } = $props();

  const buttonClass =
    'inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [@media(hover:none)]:h-8 [@media(hover:none)]:w-8';
</script>

<!-- The buttons are never disabled, because that would take the focus away from them. -->
<div role="group" aria-label={`Your votes for ${title}`} class="inline-flex shrink-0 items-center">
  <button
    type="button"
    onclick={(e) => {
      e.stopPropagation();
      if (count > 0) onChange(count - 1);
    }}
    aria-disabled={count === 0}
    aria-label={`Take back a vote from ${title}`}
    title="Take back a vote"
    class={buttonClass}
  >
    <Minus class="h-3.5 w-3.5" />
  </button>
  <span
    title={`${count} ${count === 1 ? 'vote' : 'votes'} from you`}
    class="inline-flex min-w-8 items-center justify-center gap-1 text-xs font-semibold tabular-nums {count >
    0
      ? 'text-[var(--accent)]'
      : 'text-[var(--text-muted)]'}"
  >
    <ThumbsUp class="h-3.5 w-3.5 {count > 0 ? 'fill-current' : ''}" aria-hidden="true" />
    <span role="status">{count}<span class="sr-only"> from you</span></span>
  </span>
  <button
    type="button"
    onclick={(e) => {
      e.stopPropagation();
      onChange(count + 1);
    }}
    aria-disabled={!canAdd}
    aria-label={`Add a vote to ${title}`}
    title={canAdd ? 'Add a vote' : 'You have no votes left'}
    class={buttonClass}
  >
    <Plus class="h-3.5 w-3.5" />
  </button>
</div>
