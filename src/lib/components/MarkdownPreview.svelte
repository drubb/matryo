<script lang="ts">
  import { onMount } from 'svelte';
  import { renderMarkdown } from '#lib/markdown.js';

  let {
    source = '',
  }: {
    source: string;
  } = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let html = $derived(renderMarkdown(source));
  let themeVersion = $state(0);

  function detectDarkMode(): boolean {
    if (typeof document === 'undefined') return false;
    const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
    if (meta === 'dark') return true;
    if (meta === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  onMount(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const mo = meta
      ? new MutationObserver(() => {
          themeVersion += 1;
        })
      : null;
    if (meta && mo) {
      mo.observe(meta, { attributes: true, attributeFilter: ['content'] });
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      themeVersion += 1;
    };
    mq.addEventListener('change', onChange);
    return () => {
      mo?.disconnect();
      mq.removeEventListener('change', onChange);
    };
  });

  $effect(() => {
    // Re-run whenever rendered HTML or active theme changes
    void html;
    void themeVersion;
    const root = containerEl;
    if (!root) return;

    const blocks = [...root.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')];
    if (blocks.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const { default: mermaid } = await import('mermaid');
        if (cancelled) return;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: detectDarkMode() ? 'dark' : 'default',
        });

        for (let i = 0; i < blocks.length; i++) {
          if (cancelled) return;
          const el = blocks[i];
          const encoded = el.getAttribute('data-mermaid') || '';
          const diagramSource = decodeURIComponent(encoded);
          const renderId = `matryo-mermaid-${Math.random().toString(36).slice(2, 9)}-${i}`;
          try {
            const { svg } = await mermaid.render(renderId, diagramSource);
            if (!cancelled) {
              el.innerHTML = svg;
            }
          } catch (err) {
            if (!cancelled) {
              const p = document.createElement('p');
              p.className = 'mermaid-error';
              p.textContent = `Mermaid syntax error: ${err instanceof Error ? err.message : 'invalid diagram'}`;
              el.textContent = '';
              el.appendChild(p);
            }
          }
        }
      } catch (err) {
        console.error('[matryo] Failed to load Mermaid:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  });

  function handlePreviewClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button[data-action]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();

    const wrap = btn.closest<HTMLElement>('.md-code-wrap');
    if (!wrap) return;
    const action = btn.getAttribute('data-action');

    if (action === 'wrap') {
      const next = wrap.getAttribute('data-wrapped') !== 'true';
      wrap.setAttribute('data-wrapped', String(next));
      btn.setAttribute('aria-pressed', String(next));
      btn.textContent = next ? 'Unwrap' : 'Wrap';
    } else if (action === 'copy') {
      const codeText = wrap.querySelector('pre code')?.textContent ?? '';
      navigator.clipboard?.writeText(codeText).then(
        () => {
          btn.textContent = 'Copied';
          setTimeout(() => {
            btn.textContent = 'Copy';
          }, 1500);
        },
        () => {},
      );
    }
  }
</script>

{#if source.trim()}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div bind:this={containerEl} class="md-prose" onclick={handlePreviewClick}>
    <!-- eslint-disable-next-line svelte/no-at-html-tags -->
    {@html html}
  </div>
{:else}
  <p class="text-sm text-[var(--text-muted)] italic">Nothing to preview yet.</p>
{/if}
