<script lang="ts">
  import { Globe } from '@lucide/svelte';
  import { onImageError } from '#lib/image-error.js';

  let {
    url = null,
    siteName = null,
  }: {
    url?: string | null;
    siteName?: string | null;
  } = $props();

  let faviconBroken = $state(false);

  let parsed = $derived.by(() => {
    if (!url) return null;
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u;
      }
    } catch {
      // fall through
    }
    return null;
  });

  let domain = $derived(
    parsed ? parsed.hostname.replace(/^www\./, '').toLowerCase() : siteName || 'link',
  );

  let faviconUrl = $derived(parsed ? `${parsed.origin}/favicon.ico` : null);

  $effect(() => {
    void faviconUrl;
    faviconBroken = false;
  });
</script>

<div
  class="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center select-none"
  style="background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--accent-soft) 75%, var(--bg-muted)) 0%, var(--bg-muted) 100%);"
>
  {#if faviconUrl && !faviconBroken}
    <img
      src={faviconUrl}
      alt=""
      width="32"
      height="32"
      loading="lazy"
      referrerpolicy="no-referrer"
      class="h-8 w-8 rounded-md object-contain"
      {@attach onImageError(() => (faviconBroken = true))}
    />
  {:else}
    <span class="inline-flex shrink-0" title="Website link">
      <Globe class="h-5 w-5 text-[var(--accent)] opacity-75" aria-hidden="true" />
    </span>
  {/if}
  <span
    class="max-w-full truncate text-sm font-semibold tracking-tight text-[var(--text-primary)]"
    title={domain}
  >
    {domain}
  </span>
</div>
