<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Check } from '@lucide/svelte';
  import type { Label } from '#lib/types.js';

  let {
    label,
    checked = false,
    children,
  }: {
    label: Pick<Label, 'name' | 'color'>;
    /** Shows a check mark instead of the dot, for chips that can be switched on and off. */
    checked?: boolean;
    /** Placed after the name, such as a remove button. */
    children?: Snippet;
  } = $props();
</script>

<span
  title={label.name}
  class="label-chip inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-xs font-medium"
  data-color={label.color}
  data-checked={checked || undefined}
>
  {#if checked}
    <Check class="-mx-0.5 h-3 w-3 shrink-0" strokeWidth={3} />
  {:else}
    <span class="label-dot h-2 w-2 shrink-0 rounded-full" aria-hidden="true"></span>
  {/if}
  <span class="label-name truncate">{label.name}</span>
  {@render children?.()}
</span>
