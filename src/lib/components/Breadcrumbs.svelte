<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { ChevronRight, Columns3, Ellipsis, Home, Layers, LayoutGrid } from '@lucide/svelte';
  import { boardHref } from '#lib/hrefs.js';
  import type { BreadcrumbItem } from '#lib/types.js';
  import Dropdown from './Dropdown.svelte';

  /** The path to a board. The board itself is left out, because its title follows below. */
  let {
    items,
    hrefOf = boardHref,
  }: {
    items: BreadcrumbItem[];
    /** Address of a board, which is different on public boards. */
    hrefOf?: (boardId: string) => string;
  } = $props();

  /** With more items than this, only the first one and the last two are shown. */
  const MAX_SHOWN = 4;

  let parents = $derived(items.slice(0, -1));
  let hidden = $derived(parents.length > MAX_SHOWN ? parents.slice(1, -2) : []);
  let shown = $derived(hidden.length > 0 ? [parents[0], ...parents.slice(-2)] : parents);

  function itemHref(item: BreadcrumbItem): string {
    return item.kind === 'column' && item.boardId
      ? `${hrefOf(item.boardId)}#col-${item.id}`
      : hrefOf(item.id);
  }

  function itemIcon(item: BreadcrumbItem) {
    if (item.id === 'root') return { Icon: Home, name: 'Home' };
    if (item.kind === 'column') return { Icon: Layers, name: m.column() };
    if (item.kind === 'collection') return { Icon: LayoutGrid, name: m.collection() };
    return { Icon: Columns3, name: m.board() };
  }
</script>

{#snippet separator()}
  <ChevronRight class="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
{/snippet}

{#if parents.length > 0}
  <nav aria-label={m.breadcrumb()} class="-ml-1.5 shrink-0 px-5 pt-3 text-sm">
    <!-- A shortened path stays on one line, where long names give way. -->
    <ol class="flex items-center gap-x-1 {hidden.length > 0 ? '' : 'flex-wrap'}">
      {#each shown as item, idx (`${item.kind}-${item.id}`)}
        {const { Icon, name } = $derived(itemIcon(item))}
        <!-- Columns are left out on phones. A path never starts with one. -->
        <li
          class="max-w-full min-w-0 items-center gap-1 {item.id === 'root'
            ? 'shrink-0'
            : ''} {item.kind === 'column' ? 'hidden sm:flex' : 'flex'}"
        >
          {#if idx > 0}{@render separator()}{/if}
          <a
            href={itemHref(item)}
            class="inline-flex max-w-[14rem] min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] {item.kind ===
            'column'
              ? 'font-medium text-[var(--text-muted)]'
              : 'text-[var(--text-secondary)]'}"
          >
            <span class="inline-flex shrink-0" title={name}>
              <Icon class="h-3.5 w-3.5 opacity-80" />
            </span>
            <span class="truncate" title={item.title}>{item.title}</span>
          </a>
        </li>
        {#if idx === 0 && hidden.length > 0}
          <li class="flex shrink-0 items-center gap-1">
            {@render separator()}
            <Dropdown
              label={m.show_the_whole_path()}
              class="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
            >
              {#snippet button()}<Ellipsis class="h-4 w-4" />{/snippet}
              {#snippet children(close)}
                <ol class="max-w-xs min-w-48">
                  {#each hidden as step (`${step.kind}-${step.id}`)}
                    {const { Icon: StepIcon, name: stepName } = $derived(itemIcon(step))}
                    <li>
                      <a
                        href={itemHref(step)}
                        onclick={close}
                        class="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                      >
                        <span class="inline-flex shrink-0" title={stepName}>
                          <StepIcon class="h-3.5 w-3.5 opacity-80" />
                        </span>
                        <span class="truncate" title={step.title}>{step.title}</span>
                      </a>
                    </li>
                  {/each}
                </ol>
              {/snippet}
            </Dropdown>
          </li>
        {/if}
      {/each}
    </ol>
  </nav>
{/if}
