<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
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
    { title: m.everywhere(), items: [{ keys: [m.ctrl_k(), 'Cmd + K'], text: m.search() }] },
    {
      title: m.single_keys(),
      isSingleKey: true,
      items: [
        { keys: ['/'], text: m.search() },
        { keys: ['N'], text: m.add_an_entry_to_the_current_column() },
        { keys: ['F'], text: m.filter_the_board() },
        { keys: ['X'], text: m.select_the_current_entry_and_more_of() },
        { keys: ['?'], text: m.show_this_list() },
      ],
    },
    {
      title: m.on_a_drag_handle(),
      items: [
        { keys: ['Enter', m.space()], text: m.grab_and_drop_again() },
        { keys: ['←', '↑', '↓', '→'], text: m.move() },
        { keys: [m.esc()], text: m.cancel() },
      ],
    },
    {
      title: m.in_text_fields(),
      items: [
        {
          keys: [m.shortcut_indent(), m.shortcut_outdent()],
          text: m.indent_or_outdent_in_the_markdown_editor(),
        },
        { keys: [m.ctrl_enter()], text: m.send_a_comment() },
      ],
    },
  ];

  async function toggle(e: Event & { currentTarget: HTMLInputElement }) {
    const input = e.currentTarget;
    await onChange(input.checked);
    input.checked = singleKeys; // In case it could not be saved
  }
</script>

<Modal {open} title={m.keyboard_shortcuts()} {onClose}>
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
            {m.use_single_keys_as_shortcuts_turn_this()}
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
