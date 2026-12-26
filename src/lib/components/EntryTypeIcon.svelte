<script lang="ts">
  import { Columns3, FileText, Home, Layers, LayoutGrid, Link2 } from '@lucide/svelte';
  import type { EntryType } from '#lib/types.js';

  let { type, isHome = false }: { type: EntryType | 'column'; isHome?: boolean } = $props();

  const ICONS = {
    board: { icon: Columns3, label: 'Board' },
    collection: { icon: LayoutGrid, label: 'Collection' },
    column: { icon: Layers, label: 'Column' },
    link: { icon: Link2, label: 'Link' },
    card: { icon: FileText, label: 'Card' },
  };

  let { icon: Icon, label } = $derived(isHome ? { icon: Home, label: 'Home board' } : ICONS[type]);
</script>

<span class="inline-flex shrink-0" title={label}>
  <Icon
    class="h-3.5 w-3.5 {isHome || type === 'column' ? 'opacity-80' : 'text-[var(--accent)]'}"
    aria-hidden="true"
  />
</span>
