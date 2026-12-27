<script lang="ts" module>
  const MERMAID_CACHE_MAX = 64;
  const mermaidCache = new Map<string, string>();
  let lastMermaidTheme: 'dark' | 'light' | null = null;

  function mermaidCacheKey(theme: 'dark' | 'light', encoded: string): string {
    return `${theme}\0${encoded}`;
  }

  function setCachedMermaidSvg(key: string, svg: string) {
    if (mermaidCache.has(key)) mermaidCache.delete(key);
    mermaidCache.set(key, svg);
    if (mermaidCache.size > MERMAID_CACHE_MAX) {
      const oldest = mermaidCache.keys().next().value;
      if (oldest !== undefined) mermaidCache.delete(oldest);
    }
  }
</script>

<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { onMount } from 'svelte';
  import { renderMarkdown } from '#lib/markdown.js';

  let {
    source = '',
    onToggleTask,
  }: {
    source: string;
    /** Makes checkboxes clickable. Receives the position of the task in the document
     *  and returns false if it could not be changed. */
    onToggleTask?: (index: number, checked: boolean) => boolean;
  } = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let html = $derived(renderMarkdown(source, { interactiveTasks: Boolean(onToggleTask) }));
  let themeVersion = $state(0);

  function detectDarkMode(): boolean {
    if (typeof document === 'undefined') return false;
    const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
    if (meta === 'dark') return true;
    if (meta === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function isMermaidEl(node: Node | null | undefined): node is HTMLElement {
    return (
      node instanceof HTMLElement &&
      node.classList.contains('mermaid-block') &&
      node.hasAttribute('data-mermaid')
    );
  }

  function isCodeWrapEl(node: Node | null | undefined): node is HTMLElement {
    return node instanceof HTMLElement && node.classList.contains('md-code-wrap');
  }

  function hasPreservableContent(node: Node): boolean {
    if (!(node instanceof Element)) return false;
    return Boolean(node.querySelector('.mermaid-block[data-mermaid], .md-code-wrap, img'));
  }

  function isSameShell(live: Node, next: Node): boolean {
    if (!(live instanceof Element) || !(next instanceof Element)) return false;
    if (live.tagName !== next.tagName) return false;
    if (live.attributes.length !== next.attributes.length) return false;
    for (const attr of next.attributes) {
      if (live.getAttribute(attr.name) !== attr.value) return false;
    }
    return true;
  }

  function nodesEquivalent(live: Node, next: Node): boolean {
    if (isMermaidEl(live) && isMermaidEl(next)) {
      return live.getAttribute('data-mermaid') === next.getAttribute('data-mermaid');
    }
    if (isCodeWrapEl(live) && isCodeWrapEl(next)) {
      const liveCode = live.querySelector('pre > code');
      const nextCode = next.querySelector('pre > code');
      const liveLang = live.querySelector('.md-code-lang')?.textContent ?? '';
      const nextLang = next.querySelector('.md-code-lang')?.textContent ?? '';
      return liveLang === nextLang && liveCode?.innerHTML === nextCode?.innerHTML;
    }
    return live.isEqualNode(next);
  }

  function setMermaidLoading(el: HTMLElement) {
    const p = document.createElement('p');
    p.className = 'mermaid-loading';
    p.textContent = m.rendering_diagram();
    el.textContent = '';
    el.appendChild(p);
    el.dataset.mermaidState = 'loading';
  }

  function collectMermaidBlocks(node: Node, out: HTMLElement[]) {
    if (isMermaidEl(node)) {
      out.push(node);
      return;
    }
    if (node instanceof Element) {
      for (const el of node.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')) {
        out.push(el);
      }
    }
  }

  function popMermaidFromPool(
    mermaidPool: Map<string, HTMLElement[]>,
    encoded: string,
    blocked: Set<HTMLElement>,
  ): HTMLElement | undefined {
    const list = mermaidPool.get(encoded);
    if (!list) return undefined;
    while (list.length > 0) {
      const candidate = list.pop()!;
      if (!blocked.has(candidate)) {
        blocked.add(candidate);
        return candidate;
      }
    }
    return undefined;
  }

  function prepareNewNode(
    node: Node,
    activeTheme: 'dark' | 'light',
    mermaidPool: Map<string, HTMLElement[]>,
    blockedMermaids: Set<HTMLElement>,
    usedCacheKeys: Set<string>,
  ): Node {
    const blocks: HTMLElement[] = [];
    collectMermaidBlocks(node, blocks);
    for (const block of blocks) {
      const encoded = block.getAttribute('data-mermaid') || '';
      const pooled = popMermaidFromPool(mermaidPool, encoded, blockedMermaids);
      if (pooled) {
        if (block === node) return pooled;
        block.replaceWith(pooled);
        continue;
      }
      const cacheKey = mermaidCacheKey(activeTheme, encoded);
      const cachedSvg = mermaidCache.get(cacheKey);
      if (cachedSvg && !usedCacheKeys.has(cacheKey)) {
        usedCacheKeys.add(cacheKey);
        block.innerHTML = cachedSvg;
        block.dataset.mermaidState = 'rendered';
        block.dataset.mermaidRenderedSource = encoded;
        block.dataset.mermaidTheme = activeTheme;
      } else {
        setMermaidLoading(block);
      }
    }
    return node;
  }

  function syncChildren(
    parent: Element,
    nextNodes: Node[],
    activeTheme: 'dark' | 'light',
    usedCacheKeys: Set<string>,
  ) {
    const oldNodes = [...parent.childNodes];
    let start = 0;
    let oldEnd = oldNodes.length;
    let nextEnd = nextNodes.length;

    while (
      start < oldEnd &&
      start < nextEnd &&
      nodesEquivalent(oldNodes[start], nextNodes[start])
    ) {
      start += 1;
    }
    while (
      oldEnd > start &&
      nextEnd > start &&
      nodesEquivalent(oldNodes[oldEnd - 1], nextNodes[nextEnd - 1])
    ) {
      oldEnd -= 1;
      nextEnd -= 1;
    }

    if (start === oldEnd && start === nextEnd) return;

    const oldMiddle = oldNodes.slice(start, oldEnd);
    const nextMiddle = nextNodes.slice(start, nextEnd);

    // Reserve existing mermaid blocks from the replaced slice so shifts/reorders never flash raw source
    const mermaidPool = new Map<string, HTMLElement[]>();
    const preserved = new Set<Node>();
    const blockedMermaids = new Set<HTMLElement>();
    for (const oldNode of oldMiddle) {
      const blocks: HTMLElement[] = [];
      collectMermaidBlocks(oldNode, blocks);
      for (const block of blocks) {
        if (block.dataset.mermaidState !== 'rendered') continue;
        const encoded =
          block.dataset.mermaidRenderedSource || block.getAttribute('data-mermaid') || '';
        const list = mermaidPool.get(encoded);
        if (list) list.push(block);
        else mermaidPool.set(encoded, [block]);
      }
    }

    const anchor = oldEnd < oldNodes.length ? oldNodes[oldEnd] : null;
    const pairedCount = Math.min(oldMiddle.length, nextMiddle.length);
    const finalMiddle: (Node | null)[] = nextMiddle.map(() => null);

    // First pass: claim exact mermaid matches and recurse into matching container shells
    for (let i = 0; i < pairedCount; i++) {
      const nextNode = nextMiddle[i];
      const oldNode = oldMiddle[i];

      if (isMermaidEl(oldNode) && isMermaidEl(nextNode)) {
        const nextEncoded = nextNode.getAttribute('data-mermaid') || '';
        const exactPooled = popMermaidFromPool(mermaidPool, nextEncoded, blockedMermaids);
        if (exactPooled) {
          preserved.add(exactPooled);
          finalMiddle[i] = exactPooled;
          continue;
        }
        if (blockedMermaids.has(oldNode)) continue;
        blockedMermaids.add(oldNode);
        preserved.add(oldNode);
        if (oldNode.getAttribute('data-mermaid') !== nextEncoded) {
          oldNode.setAttribute('data-mermaid', nextEncoded);
          const cacheKey = mermaidCacheKey(activeTheme, nextEncoded);
          const cachedSvg = mermaidCache.get(cacheKey);
          if (cachedSvg && !usedCacheKeys.has(cacheKey)) {
            usedCacheKeys.add(cacheKey);
            oldNode.innerHTML = cachedSvg;
            oldNode.dataset.mermaidState = 'rendered';
            oldNode.dataset.mermaidRenderedSource = nextEncoded;
            oldNode.dataset.mermaidTheme = activeTheme;
          } else if (oldNode.dataset.mermaidState === 'rendered') {
            // Keep the previous SVG visible while the updated diagram renders
            oldNode.dataset.mermaidState = 'stale';
          } else {
            setMermaidLoading(oldNode);
          }
        }
        finalMiddle[i] = oldNode;
        continue;
      }

      if (
        isSameShell(oldNode, nextNode) &&
        (hasPreservableContent(oldNode) || hasPreservableContent(nextNode))
      ) {
        preserved.add(oldNode);
        syncChildren(oldNode as Element, [...nextNode.childNodes], activeTheme, usedCacheKeys);
        const keptBlocks: HTMLElement[] = [];
        collectMermaidBlocks(oldNode, keptBlocks);
        for (const block of keptBlocks) blockedMermaids.add(block);
        finalMiddle[i] = oldNode;
      }
    }

    // Second pass: prepare remaining unmatched nodes (reusing any unclaimed mermaid blocks)
    for (let i = 0; i < nextMiddle.length; i++) {
      if (finalMiddle[i]) continue;
      const prepared = prepareNewNode(
        nextMiddle[i],
        activeTheme,
        mermaidPool,
        blockedMermaids,
        usedCacheKeys,
      );
      preserved.add(prepared);
      finalMiddle[i] = prepared;
    }

    for (const oldNode of oldMiddle) {
      if (!preserved.has(oldNode)) {
        oldNode.parentNode?.removeChild(oldNode);
      }
    }

    let cursor: Node | null = anchor;
    for (let i = finalMiddle.length - 1; i >= 0; i--) {
      const node = finalMiddle[i]!;
      if (node.parentNode !== parent || node.nextSibling !== cursor) {
        parent.insertBefore(node, cursor);
      }
      cursor = node;
    }
  }

  function syncPreviewDom(
    root: HTMLElement,
    nextHtml: string,
    activeTheme: 'dark' | 'light',
  ): HTMLElement[] {
    const template = document.createElement('template');
    template.innerHTML = nextHtml;

    const usedCacheKeys = new Set<string>();
    for (const el of root.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')) {
      if (el.dataset.mermaidState === 'rendered' && el.dataset.mermaidTheme === activeTheme) {
        const rendered = el.dataset.mermaidRenderedSource || el.getAttribute('data-mermaid') || '';
        usedCacheKeys.add(mermaidCacheKey(activeTheme, rendered));
      }
    }

    syncChildren(root, [...template.content.childNodes], activeTheme, usedCacheKeys);

    const pending: HTMLElement[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]')) {
      const encoded = el.getAttribute('data-mermaid') || '';
      const upToDate =
        el.dataset.mermaidRenderedSource === encoded &&
        el.dataset.mermaidTheme === activeTheme &&
        (el.dataset.mermaidState === 'rendered' || el.dataset.mermaidState === 'error');
      if (upToDate) continue;

      const cacheKey = mermaidCacheKey(activeTheme, encoded);
      const cachedSvg = mermaidCache.get(cacheKey);
      if (cachedSvg && !usedCacheKeys.has(cacheKey)) {
        usedCacheKeys.add(cacheKey);
        el.innerHTML = cachedSvg;
        el.dataset.mermaidState = 'rendered';
        el.dataset.mermaidRenderedSource = encoded;
        el.dataset.mermaidTheme = activeTheme;
        continue;
      }

      if (el.dataset.mermaidState !== 'rendered' && el.dataset.mermaidState !== 'stale') {
        setMermaidLoading(el);
      }
      pending.push(el);
    }
    return pending;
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
    const root = containerEl;
    const nextHtml = html;
    void themeVersion;
    if (!root) return;

    const activeTheme: 'dark' | 'light' = detectDarkMode() ? 'dark' : 'light';
    const focusedTask = root.contains(document.activeElement)
      ? document.activeElement?.getAttribute('data-task')
      : null;
    const blocks = syncPreviewDom(root, nextHtml, activeTheme);
    if (focusedTask) {
      // Ticking a task replaces its checkbox, so hand the focus to the new one.
      root.querySelector<HTMLElement>(`[data-task="${focusedTask}"]`)?.focus();
    }
    if (blocks.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const { default: mermaid } = await import('mermaid');
        if (cancelled) return;
        if (lastMermaidTheme !== activeTheme) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: activeTheme === 'dark' ? 'dark' : 'default',
          });
          lastMermaidTheme = activeTheme;
        }

        for (let i = 0; i < blocks.length; i++) {
          if (cancelled) return;
          const el = blocks[i];
          if (!el.isConnected) continue;
          const encoded = el.getAttribute('data-mermaid') || '';
          let diagramSource = '';
          try {
            diagramSource = decodeURIComponent(encoded);
          } catch {
            diagramSource = encoded;
          }
          const renderId = `matryo-mermaid-${Math.random().toString(36).slice(2, 9)}-${i}`;
          try {
            const { svg } = await mermaid.render(renderId, diagramSource);
            if (!cancelled && el.isConnected && el.getAttribute('data-mermaid') === encoded) {
              el.innerHTML = svg;
              el.dataset.mermaidState = 'rendered';
              el.dataset.mermaidRenderedSource = encoded;
              el.dataset.mermaidTheme = activeTheme;
              setCachedMermaidSvg(mermaidCacheKey(activeTheme, encoded), svg);
            }
          } catch (err) {
            document.getElementById(`d${renderId}`)?.remove();
            document.getElementById(renderId)?.remove();
            if (!cancelled && el.isConnected && el.getAttribute('data-mermaid') === encoded) {
              const p = document.createElement('p');
              p.className = 'mermaid-error';
              p.textContent = `Mermaid syntax error: ${err instanceof Error ? err.message : 'invalid diagram'}`;
              el.textContent = '';
              el.appendChild(p);
              el.dataset.mermaidState = 'error';
              el.dataset.mermaidRenderedSource = encoded;
              el.dataset.mermaidTheme = activeTheme;
            }
          }
        }
      } catch (err) {
        console.error('[matryo] Failed to load Mermaid:', err);
        if (!cancelled) {
          for (const el of blocks) {
            if (!el.isConnected || el.dataset.mermaidState !== 'loading') continue;
            const encoded = el.getAttribute('data-mermaid') || '';
            const pre = document.createElement('pre');
            pre.className = 'mermaid-fallback';
            const code = document.createElement('code');
            try {
              code.textContent = decodeURIComponent(encoded);
            } catch {
              code.textContent = encoded;
            }
            pre.appendChild(code);
            el.textContent = '';
            el.appendChild(pre);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  });

  function handleTaskChange(e: Event) {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.dataset.task) return;
    if (!onToggleTask?.(Number(box.dataset.task), box.checked)) box.checked = !box.checked;
  }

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
      btn.textContent = next ? m.unwrap() : m.wrap();
    } else if (action === 'copy') {
      const codeText = wrap.querySelector('pre code')?.textContent ?? '';
      navigator.clipboard?.writeText(codeText).then(
        () => {
          btn.textContent = m.copied();
          setTimeout(() => {
            btn.textContent = m.copy();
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
  <div
    bind:this={containerEl}
    class="md-prose"
    onclick={handlePreviewClick}
    onchange={handleTaskChange}
  ></div>
{:else}
  <p class="text-sm text-[var(--text-muted)] italic">{m.nothing_to_preview_yet()}</p>
{/if}
