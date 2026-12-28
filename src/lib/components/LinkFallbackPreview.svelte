<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { untrack } from 'svelte';
  import { Globe } from '@lucide/svelte';
  import { onImageError, onInvisibleImage } from '#lib/image-error.js';

  let {
    url = null,
    siteName = null,
    iconUrl,
  }: {
    url?: string | null;
    siteName?: string | null;
    /** Address of the site icon, where it is not the usual one. */
    iconUrl?: string;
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

  let origin = $derived(parsed?.origin ?? null);
  let iconOrigin = $state(untrack(() => origin));
  let faviconUrl = $derived(
    iconOrigin && iconOrigin === origin
      ? (iconUrl ?? `/api/site-icon?origin=${encodeURIComponent(iconOrigin)}`)
      : null,
  );

  // While an address is being typed, wait for a pause so that half-typed sites are not contacted.
  $effect(() => {
    const next = origin;
    if (next === untrack(() => iconOrigin)) return;
    const timer = setTimeout(() => {
      iconOrigin = next;
      faviconBroken = false;
    }, 600);
    return () => clearTimeout(timer);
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
      {@attach onInvisibleImage(() => (faviconBroken = true))}
    />
  {:else}
    <span class="inline-flex shrink-0" title={m.website_link()}>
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
