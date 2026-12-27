<script lang="ts">
  import { Keyboard } from '@lucide/svelte';
  import Modal from './Modal.svelte';

  let {
    open,
    singleKeys,
    onChange,
    onClose,
  }: {
    open: boolean;
    /** Whether shortcuts that are a single key are turned on. */
    singleKeys: boolean;
    onChange: (singleKeys: boolean) => Promise<void>;
    onClose: () => void;
  } = $props();

  /** Several keys in one item are alternatives. */
  const GROUPS: Array<{
    title: string;
    isSingleKey?: boolean;
    items: Array<{ keys: string[]; text: string }>;
  }> = [
    { title: 'Everywhere', items: [{ keys: ['Ctrl + K', 'Cmd + K'], text: 'Search' }] },
    {
      title: 'Single keys',
      isSingleKey: true,
      items: [
        { keys: ['/'], text: 'Search' },
        { keys: ['N'], text: 'Add an entry to the current column, or to the first one' },
        { keys: ['F'], text: 'Filter the board' },
        { keys: ['X'], text: 'Select the current entry, and more of them. Esc ends this.' },
        { keys: ['?'], text: 'Show this list' },
      ],
    },
    {
      title: 'On a drag handle',
      items: [
        { keys: ['Enter', 'Space'], text: 'Grab, and drop again' },
        { keys: ['←', '↑', '↓', '→'], text: 'Move' },
        { keys: ['Esc'], text: 'Cancel' },
      ],
    },
    {
      title: 'In text fields',
      items: [
        { keys: ['Ctrl + ]', 'Ctrl + ['], text: 'Indent or outdent in the Markdown editor' },
        { keys: ['Ctrl + Enter'], text: 'Send a comment' },
      ],
    },
  ];

  async function toggle(e: Event & { currentTarget: HTMLInputElement }) {
    const input = e.currentTarget;
    await onChange(input.checked);
    input.checked = singleKeys; // In case it could not be saved
  }
</script>

<Modal {open} title="Keyboard shortcuts" {onClose}>
  {#snippet icon()}<Keyboard class="h-4 w-4" />{/snippet}

  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.7)] space-y-5 overflow-y-auto px-6 py-5"
  >
    {#each GROUPS as group (group.title)}
      <section>
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">{group.title}</h2>
        {#if group.isSingleKey}
          <label
            class="mt-1.5 flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]"
          >
            <input
              type="checkbox"
              checked={singleKeys}
              onchange={toggle}
              class="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
            />
            Use single keys as shortcuts. Turn this off if you use speech input.
          </label>
        {/if}
        <dl class="mt-2 space-y-1.5">
          {#each group.items as item (item.text)}
            <div class="flex items-start justify-between gap-4 text-sm">
              <dt class="min-w-0 text-[var(--text-secondary)]">{item.text}</dt>
              <dd class="flex shrink-0 gap-1">
                {#each item.keys as key (key)}
                  <kbd
                    class="rounded-md border border-[var(--border)] bg-[var(--bg-app)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-primary)]"
                  >
                    {key}
                  </kbd>
                {/each}
              </dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
  </div>
</Modal>
