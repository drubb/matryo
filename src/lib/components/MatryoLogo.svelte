<script lang="ts">
  let { size = 28 }: { size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 32 32"
  fill="none"
  xmlns="http://www.w3.org/2000/svg"
  aria-hidden="true"
  class="shrink-0"
>
  <rect
    x="2"
    y="2"
    width="28"
    height="28"
    rx="8"
    fill="var(--accent-soft)"
    stroke="var(--accent)"
    stroke-width="2"
  />
  <rect
    x="7.5"
    y="7.5"
    width="17"
    height="17"
    rx="5"
    fill="var(--bg-surface)"
    stroke="var(--accent)"
    stroke-width="1.8"
    stroke-opacity="0.75"
  />
  <rect x="12" y="12" width="8" height="8" rx="2.5" fill="var(--accent)" />
</svg>
