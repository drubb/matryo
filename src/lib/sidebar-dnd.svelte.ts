import { tick } from 'svelte';
import { invalidateAll } from '$app/navigation';
import { apiRequest } from './api.js';
import { patchEntry } from './entry-api.svelte.js';
import {
  buildSidebarDropStops,
  findBoardNode,
  locateBoardInTree,
  locateColumnInTree,
  sameSidebarTarget,
  setActiveDrag,
  watchFocus,
  type KeyboardDragBridge,
  type KeyboardDragController,
  type KeyboardDragItem,
  type KeyboardDragZone,
  type SidebarDropStop,
  type SidebarDropTarget,
} from './dnd.js';
import { toasts } from './toast.svelte.js';
import type { BoardTreeColumn, BoardTreeNode, UpdateEntryPayload } from './types.js';

interface SidebarDragOptions {
  tree: () => BoardTreeNode[];
  /** The tree as currently filtered by the search field. */
  visibleTree: () => BoardTreeNode[];
  sidebar: () => HTMLElement | null;
  /** Makes sure the desktop sidebar is on screen before the drag moves into it. */
  showSidebar: () => void;
}

/** Keyboard dragging across board and sidebar, plus drops onto the sidebar tree. */
export class SidebarDragController implements KeyboardDragController {
  active = $state.raw<KeyboardDragItem | null>(null);
  zone = $state<KeyboardDragZone | null>(null);
  sidebarDropTarget = $state.raw<SidebarDropTarget | null>(null);
  announcement = $state('');
  #stops: SidebarDropStop[] = [];
  #stopIndex = 0;
  #bridge: KeyboardDragBridge | null = null;
  #options: SidebarDragOptions;

  constructor(options: SidebarDragOptions) {
    this.#options = options;
  }

  isActive = (kind: 'entry' | 'column', id: string): boolean =>
    this.active?.kind === kind && this.active.id === id;

  registerBoardBridge = (bridge: KeyboardDragBridge): (() => void) => {
    this.#bridge = bridge;
    return () => {
      if (this.#bridge === bridge) this.#bridge = null;
    };
  };

  announce = (message: string): void => {
    // Clearing briefly ensures screen readers re-announce identical consecutive strings
    this.announcement = '';
    queueMicrotask(() => {
      this.announcement = message;
    });
  };

  #collectStops(item: KeyboardDragItem): SidebarDropStop[] {
    const visibleIds = (attribute: 'board' | 'column') => {
      const rows = this.#options
        .sidebar()
        ?.querySelectorAll<HTMLElement>(`[data-sidebar-${attribute}-id]`);
      const ids = [...(rows ?? [])].map((el) => el.getAttribute(`data-sidebar-${attribute}-id`)!);
      return ids.length > 0 ? new Set(ids) : undefined;
    };
    const visibleTree = this.#options.visibleTree();
    return buildSidebarDropStops(
      visibleTree.length > 0 ? visibleTree : this.#options.tree(),
      item,
      visibleIds('board'),
      visibleIds('column'),
    );
  }

  #selectStop(index: number): void {
    this.#stopIndex = index;
    const target = this.#stops[index]?.target ?? null;
    this.sidebarDropTarget = target;
    if (!target) return;
    this.#options
      .sidebar()
      ?.querySelector<HTMLElement>(`[data-sidebar-${target.kind}-id="${target.id}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }

  #enterStops(item: KeyboardDragItem): void {
    this.#stops = this.#collectStops(item);
    const start = this.#stops.findIndex(({ target }) =>
      item.kind === 'column'
        ? target.kind === 'column' && target.boardId === item.originBoardId
        : target.kind === 'board' && target.id === item.originBoardId && target.mode === 'nest',
    );
    this.#selectStop(Math.max(0, start));
  }

  #focusHandle(kind: 'entry' | 'column', id: string): void {
    const name = kind === 'column' ? 'sidebar-column' : 'sidebar-board';
    this.#options
      .sidebar()
      ?.querySelector<HTMLButtonElement>(`[data-drag-handle="${name}:${id}"]`)
      ?.focus({ preventScroll: false });
  }

  async #restoreFocus(item: KeyboardDragItem): Promise<void> {
    await tick();
    if (item.origin === 'sidebar') this.#focusHandle(item.kind, item.id);
    else this.#bridge?.focusBoardHandle(item.kind, item.id);
  }

  #reset(): void {
    this.active = null;
    this.zone = null;
    this.sidebarDropTarget = null;
    this.#stops = [];
  }

  start = (item: KeyboardDragItem): void => {
    if (this.active) void this.cancel();
    this.active = item;
    this.zone = item.origin;
    const isEntry = item.kind === 'entry';
    if (item.origin === 'sidebar') {
      this.#enterStops(item);
      const label = this.#stops[this.#stopIndex]?.label ?? '';
      this.announce(
        `Picked up ${item.title}. ${label} ` +
          (isEntry
            ? 'Arrow keys to move, Right to move onto open board, Enter or Space to drop, Escape to cancel.'
            : 'Up/Down arrows to move, Enter or Space to drop, Escape to cancel.'),
      );
      return;
    }
    this.#stops = [];
    this.sidebarDropTarget = null;
    this.announce(
      `Picked up ${item.title}. ` +
        (isEntry
          ? 'Arrow keys to move (Left from first column enters sidebar), Enter or Space to drop, Escape to cancel.'
          : 'Left/Right arrows to reorder, Enter or Space to drop, Escape to cancel.'),
    );
  };

  startBoard = (node: BoardTreeNode): void => {
    const located = locateBoardInTree(this.#options.tree(), node.id);
    if (!located || !node.canManage) return;
    this.start({
      kind: 'entry',
      id: node.id,
      title: node.title,
      entryType: node.type,
      origin: 'sidebar',
      originBoardId: located.parentBoard?.id ?? 'root',
      originColumnId: located.parentColumn?.id ?? null,
      originIndex: located.index,
    });
  };

  startColumn = (column: BoardTreeColumn): void => {
    const located = locateColumnInTree(this.#options.tree(), column.id);
    if (!located) return;
    this.start({
      kind: 'column',
      id: column.id,
      title: column.title,
      origin: 'sidebar',
      originBoardId: column.boardId,
      originColumnId: null,
      originIndex: located.index,
    });
  };

  enterSidebarFromBoard = (item: KeyboardDragItem): void => {
    void (async () => {
      this.#options.showSidebar();
      await tick();
      this.zone = 'sidebar';
      this.#enterStops(item);
      if (this.#stops.length === 0) {
        this.announce(
          `No valid drop targets in sidebar for ${item.title}. Press Escape to cancel.`,
        );
        return;
      }
      this.announce(
        `In sidebar. ${this.#stops[this.#stopIndex].label}. Use Up/Down arrows, Right to return to board, Enter/Space to drop, Escape to cancel.`,
      );
    })();
  };

  cancel = async (options?: { restoreFocus?: boolean }): Promise<void> => {
    const current = this.active;
    if (!current) return;
    this.#bridge?.cancelBoardDrag();
    this.#reset();
    this.announce(`Cancelled moving ${current.title}.`);
    if (options?.restoreFocus ?? true) await this.#restoreFocus(current);
  };

  commit = async (): Promise<void> => {
    const current = this.active;
    if (!current) return;
    if (this.zone === 'board') {
      // The bridge reads the active item first, so start the drop before clearing it.
      const dropped = this.#bridge?.commitBoardDrop();
      this.#reset();
      await dropped;
      return;
    }

    const target = this.sidebarDropTarget;
    const label = this.#stops[this.#stopIndex]?.label ?? '';
    this.#reset();
    if (!target) {
      this.announce(`No drop target selected for ${current.title}.`);
      await this.#restoreFocus(current);
      return;
    }
    const hasMovedOn = watchFocus();
    try {
      await this.#moveTo(current.kind, current.id, target);
      this.announce(`Dropped ${current.title}: ${label}.`);
      await tick();
      if (!this.active && !hasMovedOn()) this.#focusHandle(current.kind, current.id);
    } catch (err) {
      toasts.showError(err, 'Move failed');
      if (!this.active && !hasMovedOn()) await this.#restoreFocus(current);
    }
  };

  async #moveTo(
    kind: 'entry' | 'column',
    itemId: string,
    target: SidebarDropTarget,
  ): Promise<void> {
    const tree = this.#options.tree();
    const moveEntry = async (body: UpdateEntryPayload, message?: string) => {
      await patchEntry(itemId, body);
      if (message) toasts.show(message, 'success');
      await invalidateAll();
    };

    if (target.kind === 'column' && target.mode !== 'into') {
      if (kind !== 'column' || itemId === target.id) return;
      const current = locateColumnInTree(tree, itemId)?.column.position ?? null;
      const position =
        current !== null && current < target.position ? target.position - 1 : target.position;
      if (position === current) return;
      await apiRequest(`/api/columns/${encodeURIComponent(itemId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ position }),
      });
      await invalidateAll();
      return;
    }
    if (kind !== 'entry' || itemId === target.id) return;

    if (target.kind === 'column') {
      await moveEntry({ columnId: target.id }, 'Moved entry into column');
    } else if (target.mode === 'nest') {
      await moveEntry({ targetBoardId: target.id }, 'Moved entry into board');
    } else if (target.columnId) {
      const dragged = findBoardNode(tree, itemId);
      const current = dragged?.parentColumnId === target.columnId ? dragged.position : null;
      const position =
        current !== null && current < target.position ? target.position - 1 : target.position;
      if (position !== current) {
        await moveEntry({ columnId: target.columnId, position });
      }
    }
  }

  /** Mouse drop on the sidebar tree. */
  handleDrop = async (target: SidebarDropTarget, e: DragEvent): Promise<void> => {
    this.sidebarDropTarget = null;
    setActiveDrag(null);
    const kind = target.kind === 'column' && target.mode !== 'into' ? 'column' : 'entry';
    const itemId = e.dataTransfer?.getData(`application/x-matryo-${kind}`);
    if (!itemId) return;
    try {
      await this.#moveTo(kind, itemId, target);
    } catch (err) {
      toasts.showError(err, 'Move failed');
    }
  };

  /** Clicking or focusing anything but the dragged item's own handle ends the drag. */
  handleOutsideInteraction = (e: Event): void => {
    const item = this.active;
    if (!item || !(e.target instanceof Element)) return;
    const handle = e.target.closest<HTMLElement>('[data-drag-handle]')?.dataset.dragHandle;
    const own =
      item.origin === 'board'
        ? `${item.kind}:${item.id}`
        : `sidebar-${item.kind === 'column' ? 'column' : 'board'}:${item.id}`;
    if (handle !== own) void this.cancel({ restoreFocus: false });
  };

  handleKeyDown = (e: KeyboardEvent): void => {
    const item = this.active;
    if (!item) return;
    if (e.key === 'Tab') {
      void this.cancel({ restoreFocus: false });
      return;
    }
    const isArrow =
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight';
    if (!isArrow && e.key !== 'Escape' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') {
      void this.cancel();
    } else if (!isArrow) {
      void this.commit();
    } else if (this.zone === 'board') {
      this.#bridge?.handleBoardArrow(
        e.key as Parameters<KeyboardDragBridge['handleBoardArrow']>[0],
      );
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      this.#stepStop(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'ArrowRight' && item.kind === 'entry') {
      if (this.#bridge?.enterFromSidebar(item)) {
        this.zone = 'board';
        this.sidebarDropTarget = null;
      }
    }
  };

  #stepStop(delta: number): void {
    if (this.#stops.length === 0) return;
    const next = Math.max(0, Math.min(this.#stops.length - 1, this.#stopIndex + delta));
    const stop = this.#stops[next];
    if (next === this.#stopIndex && sameSidebarTarget(this.sidebarDropTarget, stop.target)) return;
    this.#selectStop(next);
    this.announce(stop.label);
  }
}
