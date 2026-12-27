import { m } from '#lib/paraglide/messages.js';
import { tick } from 'svelte';
import type { BoardDragDrop } from './board-dnd.svelte.js';
import type { BoardSort } from './board-sort.svelte.js';
import { isContainerType, type BoardState } from './board-state.svelte.js';
import {
  isSelfOrDescendantBoard,
  watchFocus,
  type KeyboardDragBridge,
  type KeyboardDragController,
  type KeyboardDragItem,
} from './dnd.js';
import { toasts } from './toast.svelte.js';
import type { BoardTreeNode, ColumnWithEntries, EntrySummary } from './types.js';

type ArrowKey = Parameters<KeyboardDragBridge['handleBoardArrow']>[0];

export function focusBoardHandle(kind: 'entry' | 'column', id: string): void {
  void tick().then(() =>
    document
      .querySelector<HTMLButtonElement>(`[data-drag-handle="${kind}:${id}"]`)
      ?.focus({ preventScroll: false }),
  );
}

/**
 * The board's half of keyboard dragging. Items that start here are previewed live in their new
 * place. Items from the sidebar only show an insertion mark until they are dropped.
 */
export class BoardKeyboardDrag implements KeyboardDragBridge {
  #controller: KeyboardDragController;
  #state: BoardState;
  #mouse: BoardDragDrop;
  #tree: () => BoardTreeNode[];
  #sort: BoardSort;
  #snapshot: ColumnWithEntries[] | null = null;
  /** Repeats the last move on screen, for when the board is reloaded during the drag. */
  #repeatMove: (() => void) | null = null;
  #dropColumn = 0;
  #dropPosition = 0;

  constructor(
    controller: KeyboardDragController,
    state: BoardState,
    mouse: BoardDragDrop,
    tree: () => BoardTreeNode[],
    sort: BoardSort,
  ) {
    this.#controller = controller;
    this.#state = state;
    this.#mouse = mouse;
    this.#tree = tree;
    this.#sort = sort;
  }

  focusBoardHandle = focusBoardHandle;

  startEntry = (entry: EntrySummary): void => {
    const found = this.#state.findEntry(entry.id);
    if (!found) return;
    this.#begin();
    this.#controller.start({
      kind: 'entry',
      id: entry.id,
      title: entry.title,
      entryType: entry.type,
      origin: 'board',
      originBoardId: this.#state.board.id,
      originColumnId: found.column.id,
      originIndex: found.index,
    });
  };

  startColumn = (column: ColumnWithEntries): void => {
    const index = this.#state.columns.findIndex((c) => c.id === column.id);
    if (index === -1) return;
    this.#begin();
    this.#controller.start({
      kind: 'column',
      id: column.id,
      title: column.title,
      origin: 'board',
      originBoardId: this.#state.board.id,
      originColumnId: null,
      originIndex: index,
    });
  };

  #begin(): void {
    this.#snapshot = this.#state.columns;
    this.#repeatMove = null;
  }

  #move(active: KeyboardDragItem, move: () => void): void {
    this.#repeatMove = move;
    move();
    focusBoardHandle(active.kind, active.id);
  }

  /** The save of an earlier drop can reload the board during the next drag. */
  handleReload = (): void => {
    const active = this.#controller.active;
    if (!active) return;
    if (this.#snapshot) this.#snapshot = this.#state.columns;
    if (this.#repeatMove) this.#move(active, this.#repeatMove);
  };

  /** Focuses a dropped item, unless the user is already doing something else. */
  #focusDropped(kind: 'entry' | 'column', id: string, hasMovedOn: () => boolean): void {
    if (!this.#controller.active && !hasMovedOn()) focusBoardHandle(kind, id);
  }

  /** Collections have a single hidden column, so its name is left out of announcements. */
  #inColumn(column: ColumnWithEntries): string {
    return this.#state.isCollection ? '' : m.in_column({ title: column.title });
  }

  #markPosition(columnIndex: number, position: number): void {
    const column = this.#state.columns[columnIndex];
    if (!column) {
      this.#mouse.entryDropTarget = null;
      return;
    }
    this.#dropColumn = columnIndex;
    const { length } = column.entries;
    this.#dropPosition = this.#sort.active ? length : Math.max(0, Math.min(position, length));
    const before = column.entries[this.#dropPosition];
    this.#mouse.entryDropTarget = {
      columnId: column.id,
      entryId: before?.id ?? null,
      mode: before ? 'before' : 'after',
    };
  }

  #restoreSnapshot(): void {
    this.#mouse.entryDropTarget = null;
    if (this.#snapshot) this.#state.columns = this.#snapshot;
    this.#snapshot = null;
    this.#repeatMove = null;
  }

  enterFromSidebar = (item: KeyboardDragItem): boolean => {
    const { board, columns, isCollection } = this.#state;
    if (item.kind !== 'entry' || columns.length === 0) return false;
    if (
      item.entryType &&
      isContainerType(item.entryType) &&
      isSelfOrDescendantBoard(this.#tree(), item.id, board.id)
    ) {
      return false;
    }
    this.#markPosition(0, 0);
    const place = isCollection ? board.title : m.column_with_title({ title: columns[0].title });
    this.#controller.announce(
      this.#sort.active
        ? m.ready_to_drop_in_place({ title: item.title, place })
        : m.ready_to_drop_in_place_at_position({
            title: item.title,
            place,
            position: 1,
            total: columns[0].entries.length + 1,
          }),
    );
    return true;
  };

  handleBoardArrow = (key: ArrowKey): boolean => {
    const active = this.#controller.active;
    if (!active) return false;
    if (active.kind === 'column') return this.#moveColumn(active, key);
    if (active.origin === 'sidebar' || !this.#state.findEntry(active.id)) {
      return this.#moveMark(active, key);
    }
    return this.#moveEntry(active, key);
  };

  #moveColumn(active: KeyboardDragItem, key: ArrowKey): boolean {
    const { columns } = this.#state;
    const index = columns.findIndex((c) => c.id === active.id);
    if (index === -1) return false;
    const target = index + (key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0);
    if (target === index || target < 0 || target >= columns.length) return true;
    this.#move(active, () => this.#state.moveColumnLocally(active.id, target));
    this.#controller.announce(
      m.moved_column_to_position({
        title: active.title,
        position: target + 1,
        count: columns.length,
      }),
    );
    return true;
  }

  #moveMark(active: KeyboardDragItem, key: ArrowKey): boolean {
    const { columns, isCollection } = this.#state;
    if (!columns[this.#dropColumn]) return false;
    if (key === 'ArrowLeft' && (isCollection || this.#dropColumn === 0)) {
      this.#mouse.entryDropTarget = null;
      this.#controller.enterSidebarFromBoard(active);
      return true;
    }
    if (key === 'ArrowRight' && (isCollection || this.#dropColumn === columns.length - 1)) {
      return true;
    }
    const columnStep = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
    const rowStep = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    if (this.#sort.active && rowStep !== 0) {
      this.#sort.explain();
      return true;
    }
    this.#markPosition(this.#dropColumn + columnStep, this.#dropPosition + rowStep);
    const column = columns[this.#dropColumn];
    if (this.#sort.active) {
      this.#controller.announce(
        m.ready_to_drop_title_in_column({ title: active.title, in_column: this.#inColumn(column) }),
      );
      return true;
    }
    this.#controller.announce(
      m.drop_position({
        position: this.#dropPosition + 1,
        total: column.entries.length + 1,
        in_column: this.#inColumn(column),
      }),
    );
    return true;
  }

  #moveEntry(active: KeyboardDragItem, key: ArrowKey): boolean {
    const { columns, isCollection } = this.#state;
    const source = this.#state.findEntry(active.id)!;

    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (this.#sort.active) {
        this.#sort.explain();
        return true;
      }
      const target = source.index + (key === 'ArrowUp' ? -1 : 1);
      if (target < 0 || target >= source.column.entries.length) return true;
      this.#move(active, () => this.#state.moveEntryLocally(active.id, source.column.id, target));
      this.#controller.announce(
        m.moved_title_to_position({
          title: active.title,
          position: target + 1,
          count: source.column.entries.length,
          in_column: this.#inColumn(source.column),
        }),
      );
      return true;
    }

    const columnIndex = columns.findIndex((c) => c.id === source.column.id);
    if (key === 'ArrowLeft' && (isCollection || columnIndex === 0)) {
      // Left of the first column is the sidebar.
      this.#restoreSnapshot();
      this.#controller.enterSidebarFromBoard(active);
      return true;
    }
    const target = columns[columnIndex + (key === 'ArrowLeft' ? -1 : 1)];
    if (isCollection || !target) return true;
    if (this.#sort.active) {
      // At the end of the column, or where the entry came from
      const place = target.id === active.originColumnId ? active.originIndex : Infinity;
      this.#move(active, () => this.#state.moveEntryLocally(active.id, target.id, place));
      this.#controller.announce(
        m.moved_title_to_column({ title: active.title, column: target.title }),
      );
      return true;
    }
    const position = Math.min(source.index, target.entries.length);
    this.#move(active, () => this.#state.moveEntryLocally(active.id, target.id, position));
    this.#controller.announce(
      m.moved_title_to_column_position({
        title: active.title,
        column: target.title,
        position: position + 1,
        total: target.entries.length + 1,
      }),
    );
    return true;
  }

  commitBoardDrop = async (): Promise<void> => {
    const active = this.#controller.active;
    if (!active) return;
    if (active.kind === 'column') {
      const index = this.#state.columns.findIndex((c) => c.id === active.id);
      await this.#commit(
        active,
        index === active.originIndex,
        index,
        m.column_with_title({ title: active.title }),
        () => this.#state.patchColumn(active.id, { position: index }),
      );
      return;
    }

    const source = active.origin === 'sidebar' ? null : this.#state.findEntry(active.id);
    if (!source) {
      const column = this.#state.columns[this.#dropColumn];
      const position = this.#dropPosition;
      this.#mouse.entryDropTarget = null;
      this.#snapshot = null;
      this.#repeatMove = null;
      if (!column) return;
      const hasMovedOn = watchFocus();
      await this.#state.receiveEntry(active.id, column, position);
      this.#controller.announce(this.#dropped(active.title, column, position));
      this.#focusDropped('entry', active.id, hasMovedOn);
      return;
    }

    const unchanged =
      source.column.id === active.originColumnId && source.index === active.originIndex;
    await this.#commit(
      active,
      unchanged,
      source.index,
      active.title,
      () =>
        this.#state.patchEntry(active.id, { columnId: source.column.id, position: source.index }),
      this.#dropped(active.title, source.column, source.index),
    );
  };

  #dropped(what: string, column: ColumnWithEntries, position: number): string {
    return this.#sort.active
      ? m.dropped_title_in_column({ title: what, in_column: this.#inColumn(column) })
      : m.dropped_title_at_position({ title: what, position: position + 1 });
  }

  async #commit(
    active: KeyboardDragItem,
    unchanged: boolean,
    index: number,
    what: string,
    send: () => Promise<unknown>,
    done: string = m.dropped_title_at_position({ title: what, position: index + 1 }),
  ): Promise<void> {
    const previous = this.#snapshot;
    this.#snapshot = null;
    this.#repeatMove = null;
    if (unchanged || index === -1) {
      focusBoardHandle(active.kind, active.id);
      this.#controller.announce(
        active.kind === 'entry' && this.#sort.active
          ? m.title_stayed_where_it_was({ title: active.title })
          : m.title_stayed_in_position({
              title: active.title,
              position: active.originIndex + 1,
            }),
      );
      return;
    }
    const hasMovedOn = watchFocus();
    try {
      await send();
      await this.#state.refresh();
      this.#controller.announce(done);
      this.#focusDropped(active.kind, active.id, hasMovedOn);
    } catch (err) {
      if (previous) {
        this.#state.columns = previous;
        this.handleReload();
      }
      toasts.showError(err, m.failed_to_move_what({ what }));
    }
  }

  cancelBoardDrag = (): void => this.#restoreSnapshot();
}
