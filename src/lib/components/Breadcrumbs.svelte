<script lang="ts">
  import { ChevronRight, Columns3, Home, Layers, LayoutGrid } from '@lucide/svelte';
  import type { BreadcrumbItem } from '#lib/types.js';

  let {
    items = [],
  }: {
    items: BreadcrumbItem[];
  } = $props();

  function itemHref(item: BreadcrumbItem): string {
    if (item.kind === 'column' && item.boardId) {
      const base = item.boardId === 'root' ? '/' : `/boards/${item.boardId}`;
      return `${base}#col-${item.id}`;
    }
    return item.id === 'root' ? '/' : `/boards/${item.id}`;
  }
</script>

<nav aria-label="Breadcrumb" class="min-w-0 flex-1">
  <ol class="flex min-w-0 items-center gap-1 overflow-x-auto text-sm">
    {#each items as item, idx (`${item.kind}-${item.id}`)}
      {#if idx > 0}
        <li aria-hidden="true" class="shrink-0 text-[var(--text-muted)]" title="Separator">
          <ChevronRight class="h-3.5 w-3.5" />
        </li>
      {/if}
      <li class="min-w-0 shrink-0">
        {#if idx === items.length - 1}
          <span
            aria-current="page"
            class="inline-flex max-w-[14rem] items-center gap-1.5 rounded-md px-1.5 py-1 font-semibold text-[var(--text-primary)]"
          >
            {#if item.id === 'root'}
              <span class="inline-flex shrink-0" title="Home board">
                <Home class="h-3.5 w-3.5 opacity-80" />
              </span>
            {:else if item.kind === 'column'}
              <span class="inline-flex shrink-0" title="Column">
                <Layers class="h-3.5 w-3.5 opacity-75" />
              </span>
            {:else if item.kind === 'collection'}
              <span class="inline-flex shrink-0" title="Collection">
                <LayoutGrid class="h-3.5 w-3.5 text-[var(--accent)]" />
              </span>
            {:else}
              <span class="inline-flex shrink-0" title="Board">
                <Columns3 class="h-3.5 w-3.5 text-[var(--accent)]" />
              </span>
            {/if}
            <span class="truncate">{item.title}</span>
          </span>
        {:else}
          <a
            href={itemHref(item)}
            class="inline-flex max-w-[11rem] items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] {item.kind ===
            'column'
              ? 'font-medium text-[var(--text-muted)]'
              : 'text-[var(--text-secondary)]'}"
          >
            {#if item.id === 'root'}
              <span class="inline-flex shrink-0" title="Home board">
                <Home class="h-3.5 w-3.5 opacity-80" />
              </span>
            {:else if item.kind === 'column'}
              <span class="inline-flex shrink-0" title="Column">
                <Layers class="h-3 w-3 opacity-75" />
              </span>
            {:else if item.kind === 'collection'}
              <span class="inline-flex shrink-0" title="Collection">
                <LayoutGrid class="h-3.5 w-3.5 opacity-80" />
              </span>
            {:else}
              <span class="inline-flex shrink-0" title="Board">
                <Columns3 class="h-3.5 w-3.5 opacity-80" />
              </span>
            {/if}
            <span class="truncate">{item.title}</span>
          </a>
        {/if}
      </li>
    {/each}
  </ol>
</nav>
