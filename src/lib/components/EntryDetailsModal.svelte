<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { ExternalLink } from '@lucide/svelte';
  import type { EntryCounts, EntrySummary, Label } from '#lib/types.js';
  import type { VotingState } from '#lib/voting.js';
  import AttachmentList from './AttachmentList.svelte';
  import CommentList from './CommentList.svelte';
  import EntryMeta from './EntryMeta.svelte';
  import EntryTypeIcon from './EntryTypeIcon.svelte';
  import MarkdownPreview from './MarkdownPreview.svelte';
  import Modal from './Modal.svelte';
  import VoteList from './VoteList.svelte';

  /** Shows a card or link to people who cannot edit it. */
  let {
    entry,
    voting,
    labels,
    onCountsChanged,
    onClose,
  }: {
    entry: EntrySummary | null;
    /** Absent where voting is turned off. */
    voting?: VotingState;
    labels: Label[];
    onCountsChanged: (entryId: string, counts: EntryCounts) => void;
    onClose: () => void;
  } = $props();
</script>

<Modal open={entry !== null} title={entry?.title ?? ''} wide={entry?.type === 'card'} {onClose}>
  {#snippet icon()}<EntryTypeIcon type={entry?.type ?? 'card'} />{/snippet}
  {#if entry}
    <div
      class="kanban-scroll max-h-[calc(var(--safe-height)*0.7)] space-y-3 overflow-y-auto px-6 py-5"
    >
      {#if entry.url}
        <a
          href={entry.url}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex max-w-full items-center gap-1.5 text-sm font-medium text-[var(--accent)] underline underline-offset-2"
        >
          <span class="truncate">{entry.url}</span>
          <ExternalLink class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span class="sr-only">{m.opens_in_new_tab_in_brackets()}</span>
        </a>
      {/if}
      <EntryMeta {entry} {labels} showAll />
      {#if !entry.description}
        <p class="text-sm text-[var(--text-secondary)]">{m.no_description()}</p>
      {:else if entry.type === 'card'}
        <MarkdownPreview source={entry.description} />
      {:else}
        <p class="text-sm leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
          {entry.description}
        </p>
      {/if}
      {#if voting}
        <VoteList {entry} {voting} onChanged={(counts) => onCountsChanged(entry.id, counts)} />
      {/if}
      <AttachmentList
        entryId={entry.id}
        canWrite={false}
        onCountChanged={(attachmentCount) => onCountsChanged(entry.id, { attachmentCount })}
      />
      <CommentList
        entryId={entry.id}
        canWrite={false}
        onCountChanged={(commentCount) => onCountsChanged(entry.id, { commentCount })}
      />
    </div>
  {/if}
</Modal>
