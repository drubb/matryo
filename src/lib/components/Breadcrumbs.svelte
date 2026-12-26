<script lang="ts">
  import { ChevronRight, Columns3, Home, Layers, LayoutGrid } from '@lucide/svelte';
  import type { BreadcrumbItem } from '#lib/types.js';

  /** The path to a board. The board itself is left out, because its title follows below. */
  let { items }: { items: BreadcrumbItem[] } = $props();

  let parents = $derived(items.slice(0, -1));

  function itemHref(item: BreadcrumbItem): string {
    if (item.kind === 'column' && item.boardId) {
      const base = item.boardId === 'root' ? '/' : `/boards/${encodeURIComponent(item.boardId)}`;
      return `${base}#col-${item.id}`;
    }
    return item.id === 'root' ? '/' : `/boards/${encodeURIComponent(item.id)}`;
  }

  function itemIcon(item: BreadcrumbItem) {
    if (item.id === 'root') return { Icon: Home, name: 'Home board' };
    if (item.kind === 'column') return { Icon: Layers, name: 'Column' };
    if (item.kind === 'collection') return { Icon: LayoutGrid, name: 'Collection' };
    return { Icon: Columns3, name: 'Board' };
  }
</script>

{#if parents.length > 0}
  <nav aria-label="Breadcrumb" class="-ml-1.5 shrink-0 px-5 pt-3 text-sm">
    <ol class="flex flex-wrap items-center gap-x-1">
      {#each parents as item, idx (`${item.kind}-${item.id}`)}
        {const { Icon, name } = $derived(itemIcon(item))}
        <!-- Columns are left out on phones. A path never starts with one. -->
        <li
          class="min-w-0 max-w-full items-center gap-1 {item.kind === 'column'
            ? 'hidden sm:flex'
            : 'flex'}"
        >
          {#if idx > 0}
            <ChevronRight class="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          {/if}
          <a
            href={itemHref(item)}
            class="inline-flex min-w-0 max-w-[14rem] items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] {item.kind ===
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
      {/each}
    </ol>
  </nav>
{/if}
