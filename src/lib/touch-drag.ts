/** Moving the finger less than this is a tap. */
const START_DISTANCE = 6;
/** How close to the edge of a scrollable area it starts to scroll. */
const EDGE = 36;
const MAX_SCROLL_STEP = 14;

interface Point {
  x: number;
  y: number;
}

/**
 * Lets a handle drag its `draggable` parent by touch. Browsers on phones start native drags only
 * after a long press, if at all, and hardly scroll meanwhile. This sends the same drag events
 * instead, so everything that accepts a mouse drag works without knowing about touch.
 */
export function touchDrag(handle: HTMLElement): () => void {
  let cancel: (() => void) | null = null;

  const onTouchStart = (e: TouchEvent) => {
    cancel?.();
    const source = handle.closest<HTMLElement>('[draggable="true"]');
    if (!source || e.touches.length !== 1) return;
    // Keeps the browser from scrolling, and from its own reaction to a long press.
    e.preventDefault();
    cancel = followFinger(handle, source, toPoint(e.touches[0]));
  };

  handle.addEventListener('touchstart', onTouchStart, { passive: false });
  return () => {
    cancel?.();
    handle.removeEventListener('touchstart', onTouchStart);
  };
}

function followFinger(handle: HTMLElement, source: HTMLElement, start: Point): () => void {
  const data = new Map<string, string>();
  let point = start;
  let badge: HTMLElement | null = null;
  let frame = 0;
  let hasMoved = false;
  let accepted = false;

  const update = () => {
    const target = document.elementFromPoint(point.x, point.y);
    accepted = target !== null && send('dragover', target, point, data);
    hasMoved = false;
  };
  const onFrame = () => {
    if (scrollNearEdge(point) || hasMoved) update();
    if (badge) placeBadge(badge, point);
    frame = requestAnimationFrame(onFrame);
  };
  const onTouchMove = (e: TouchEvent) => {
    point = toPoint(e.targetTouches[0]);
    hasMoved = true;
    if (badge || Math.hypot(point.x - start.x, point.y - start.y) < START_DISTANCE) return;
    send('dragstart', source, start, data);
    badge = createBadge(handle);
    onFrame();
  };
  const finish = () => {
    cancelAnimationFrame(frame);
    handle.removeEventListener('touchmove', onTouchMove);
    handle.removeEventListener('touchend', onTouchEnd);
    handle.removeEventListener('touchcancel', finish);
    if (!badge) return;
    badge.remove();
    badge = null;
    send('dragend', source, point, data);
  };
  const onTouchEnd = () => {
    if (badge) {
      update();
      if (accepted) send('drop', document.elementFromPoint(point.x, point.y)!, point, data);
    }
    finish();
  };

  handle.addEventListener('touchmove', onTouchMove);
  handle.addEventListener('touchend', onTouchEnd);
  handle.addEventListener('touchcancel', finish);
  return finish;
}

function toPoint(touch: Touch): Point {
  return { x: touch.clientX, y: touch.clientY };
}

/** Returns whether something handled the event. For `dragover`, this means a drop is possible. */
function send(type: string, target: Element, point: Point, data: Map<string, string>): boolean {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: point.x,
    clientY: point.y,
  });
  // A real DataTransfer cannot be filled by scripts in every browser.
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: [...data.keys()],
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: (format: string, value: string) => data.set(format, value),
      getData: (format: string) => data.get(format) ?? '',
    },
  });
  return !target.dispatchEvent(event);
}

function scrollNearEdge({ x, y }: Point): boolean {
  let scrolled = false;
  for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
    const canScrollX = el.scrollWidth > el.clientWidth;
    const canScrollY = el.scrollHeight > el.clientHeight;
    if (!canScrollX && !canScrollY) continue;
    const { overflowX, overflowY } = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const { scrollLeft, scrollTop } = el;
    if (canScrollX && /auto|scroll/.test(overflowX)) {
      el.scrollLeft += scrollStep(x, box.left, box.right);
    }
    if (canScrollY && /auto|scroll/.test(overflowY)) {
      el.scrollTop += scrollStep(y, box.top, box.bottom);
    }
    scrolled ||= el.scrollLeft !== scrollLeft || el.scrollTop !== scrollTop;
  }
  return scrolled;
}

/** Faster the closer the finger is to the edge. */
function scrollStep(position: number, start: number, end: number): number {
  const beforeEnd = Math.max(0, EDGE - (end - position));
  const afterStart = Math.max(0, EDGE - (position - start));
  return Math.round(((beforeEnd - afterStart) / EDGE) * MAX_SCROLL_STEP);
}

/** Shows what is being moved, above the finger, so that it does not cover the drop position. */
function createBadge(handle: HTMLElement): HTMLElement {
  const badge = document.createElement('div');
  badge.className = 'touch-drag-badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = handle.getAttribute('aria-label')?.replace(/^Drag \w+ /, '') ?? '';
  // Nothing outside an open dialog is visible above it.
  (handle.closest('dialog') ?? document.body).append(badge);
  return badge;
}

function placeBadge(badge: HTMLElement, { x, y }: Point): void {
  const halfWidth = badge.offsetWidth / 2;
  const left = Math.min(Math.max(x, halfWidth + 8), window.innerWidth - halfWidth - 8);
  badge.style.translate = `calc(${left}px - 50%) calc(${y}px - 100% - 1.25rem)`;
}
