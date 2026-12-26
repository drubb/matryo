<script lang="ts">
  import { LABEL_COLOR_MENU, type LabelColor } from '#lib/label-colors.js';

  let {
    value = $bindable(),
    label,
    onchange,
  }: { value: LabelColor; label: string; onchange?: () => void } = $props();
</script>

<span class="label-chip inline-flex shrink-0 items-center gap-1.5" data-color={value}>
  <span class="label-dot h-3 w-3 rounded-full" aria-hidden="true"></span>
  <select
    bind:value
    {onchange}
    aria-label={label}
    class="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)]"
  >
    {#each LABEL_COLOR_MENU as color (color)}
      <option value={color}>{color[0].toUpperCase() + color.slice(1)}</option>
    {/each}
  </select>
</span>
