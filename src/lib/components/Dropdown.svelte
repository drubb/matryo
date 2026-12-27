<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ClassValue } from 'svelte/elements';

  /** A button that opens a small panel, such as a menu or a list of filters. */
  let {
    label,
    class: buttonClass,
    align = 'start',
    button,
    children,
  }: {
    label: string;
    class: ClassValue;
    /** The side of the button that the panel lines up with. */
    align?: 'start' | 'end';
    button: Snippet;
    /** Gets a function that closes the panel and returns the focus to the button. */
    children: Snippet<[close: () => void]>;
  } = $props();

  const GAP = 6;
  const EDGE = 12;
  /** With less space than this below the button, the panel opens above it if there is more. */
  const MIN_HEIGHT = 240;

  const uid = $props.id();
  let buttonEl = $state<HTMLButtonElement | null>(null);
  let panelEl = $state<HTMLDivElement | null>(null);
  let open = $state(false);

  function close() {
    panelEl?.hidePopover();
  }

  function place() {
    if (!buttonEl || !panelEl) return;
    const at = buttonEl.getBoundingClientRect();
    const below = innerHeight - at.bottom - GAP - EDGE;
    const above = at.top - GAP - EDGE;
    const isAbove = below < Math.min(panelEl.scrollHeight, MIN_HEIGHT) && above > below;
    panelEl.style.maxHeight = `${isAbove ? above : below}px`;
    const { offsetWidth: width, offsetHeight: height } = panelEl;
    const left = align === 'end' ? at.right - width : at.left;
    panelEl.style.left = `${Math.max(EDGE, Math.min(left, innerWidth - width - EDGE))}px`;
    panelEl.style.top = `${isAbove ? at.top - GAP - height : at.bottom + GAP}px`;
  }

  // The panel is above everything else on the page, so it does not move along with the button.
  $effect(() => {
    if (!open) return;
    const follow = (e: Event) => {
      if (e.target !== panelEl) place();
    };
    addEventListener('resize', follow);
    addEventListener('scroll', follow, true);
    return () => {
      removeEventListener('resize', follow);
      removeEventListener('scroll', follow, true);
    };
  });
</script>

<button
  bind:this={buttonEl}
  type="button"
  popovertarget={uid}
  aria-expanded={open}
  aria-label={label}
  title={label}
  class={buttonClass}
>
  {@render button()}
</button>
<div
  bind:this={panelEl}
  id={uid}
  popover="auto"
  role="group"
  aria-label={label}
  onbeforetoggle={(e) => {
    open = e.newState === 'open';
    // Its size is known once it is shown, which is still before the browser paints it
    if (open) requestAnimationFrame(place);
  }}
  class="kanban-scroll fixed inset-auto m-0 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-primary)] shadow-lg"
>
  {@render children(close)}
</div>
