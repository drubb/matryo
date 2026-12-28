<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Columns3, FileText, Home, Layers, LayoutGrid, Link2 } from '@lucide/svelte';
  import type { EntryType } from '#lib/types.js';

  let { type, isHome = false }: { type: EntryType | 'column'; isHome?: boolean } = $props();

  const ICONS = {
    board: { icon: Columns3, label: m.board() },
    collection: { icon: LayoutGrid, label: m.collection() },
    column: { icon: Layers, label: m.column() },
    link: { icon: Link2, label: m.link() },
    card: { icon: FileText, label: m.card() },
  };

  let { icon: Icon, label } = $derived(isHome ? { icon: Home, label: m.home() } : ICONS[type]);
</script>

<span class="inline-flex shrink-0" title={label}>
  <Icon
    class="h-3.5 w-3.5 {isHome || type === 'column' ? 'opacity-80' : 'text-[var(--accent)]'}"
    aria-hidden="true"
  />
</span>
