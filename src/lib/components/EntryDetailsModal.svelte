<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import type { Snippet } from 'svelte';
  import { ExternalLink } from '@lucide/svelte';
  import type { EntryLabel, EntrySummary } from '#lib/types.js';
  import EntryMeta from './EntryMeta.svelte';
  import EntryTypeIcon from './EntryTypeIcon.svelte';
  import MarkdownPreview from './MarkdownPreview.svelte';
  import Modal from './Modal.svelte';

  /** Shows a card or link to people who cannot edit it. */
  let {
    entry,
    labels,
    onClose,
    children,
  }: {
    entry: EntrySummary | null;
    labels: EntryLabel[];
    onClose: () => void;
    /** What follows the text, such as files and comments. */
    children: Snippet<[entry: EntrySummary]>;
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
      <EntryMeta {entry} {labels} showAll showDone />
      {#if !entry.description}
        <p class="text-sm text-[var(--text-secondary)]">{m.no_description()}</p>
      {:else if entry.type === 'card'}
        <MarkdownPreview source={entry.description} />
      {:else}
        <p class="text-sm leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
          {entry.description}
        </p>
      {/if}
      {@render children(entry)}
    </div>
  {/if}
</Modal>
