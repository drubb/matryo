import type { BoardSort } from './board-sort.svelte.js';
import type { BoardState } from './board-state.svelte.js';
import {
  getActiveDrag,
  isSelfOrDescendantBoard,
  setActiveDrag,
  type ColumnDropTarget,
  type EntryDropMode,
  type EntryDropTarget,
} from './dnd.js';
import type { BoardTreeNode, EntrySummary } from './types.js';

const ENTRY_TYPE = 'application/x-matryo-entry';
const COLUMN_TYPE = 'application/x-matryo-column';

/** Mouse drag and drop on the board. Entries can also arrive from the sidebar. */
export class BoardDragDrop {
  draggedEntryId = $state<string | null>(null);
  draggedColumnId = $state<string | null>(null);
  entryDropTarget = $state.raw<EntryDropTarget | null>(null);
  columnDropTarget = $state.raw<ColumnDropTarget | null>(null);
  #state: BoardState;
  #tree: () => BoardTreeNode[];
  #sort: BoardSort;

  constructor(state: BoardState, tree: () => BoardTreeNode[], sort: BoardSort) {
    this.#state = state;
    this.#tree = tree;
    this.#sort = sort;
  }

  #activeId(kind: 'entry' | 'column'): string | null {
    const active = getActiveDrag();
    const own = kind === 'entry' ? this.draggedEntryId : this.draggedColumnId;
    return own ?? (active?.kind === kind ? active.id : null);
  }

  clear = (): void => {
    this.draggedEntryId = null;
    this.draggedColumnId = null;
    this.entryDropTarget = null;
    this.columnDropTarget = null;
    setActiveDrag(null);
  };

  onEntryDragStart = (entry: EntrySummary, e: DragEvent): void => {
    this.draggedEntryId = entry.id;
    this.draggedColumnId = null;
    setActiveDrag({ kind: 'entry', id: entry.id });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(ENTRY_TYPE, entry.id);
      e.dataTransfer.setData('text/plain', entry.title);
    }
  };

  onEntryDragOver = (target: EntrySummary, mode: EntryDropMode): void => {
    const activeId = this.#activeId('entry');
    if (!activeId || !target.columnId) return;
    if (mode === 'nest' && isSelfOrDescendantBoard(this.#tree(), activeId, target.id)) return;
    // The place inside a sorted column is not up to the user, so the whole column is the target.
    if (mode !== 'nest' && this.#sort.active) {
      this.onColumnAreaDragOver(target.columnId);
      return;
    }
    this.entryDropTarget = { columnId: target.columnId, entryId: target.id, mode };
  };

  onColumnAreaDragOver = (columnId: string): void => {
    const activeId = this.#activeId('entry');
    if (!activeId || isSelfOrDescendantBoard(this.#tree(), activeId, this.#state.board.id)) return;
    if (this.#isFixed(activeId, columnId)) {
      this.entryDropTarget = null;
      return;
    }
    this.entryDropTarget = { columnId, entryId: null, mode: 'after' };
  };

  onEntryDrop = async (target: EntrySummary, mode: EntryDropMode, e: DragEvent): Promise<void> => {
    const entryId = this.draggedEntryId || e.dataTransfer?.getData(ENTRY_TYPE);
    this.clear();
    if (!entryId || !target.columnId || entryId === target.id) return;

    if (mode === 'nest') {
      if (isSelfOrDescendantBoard(this.#tree(), entryId, target.id)) return;
      await this.#state.nestEntry(entryId, target);
      return;
    }

    const column = this.#state.columns.find((c) => c.id === target.columnId);
    if (!column) return;
    const others = column.entries.filter((item) => item.id !== entryId);
    const targetIdx = others.findIndex((item) => item.id === target.id);
    await this.#dropAt(
      entryId,
      column.id,
      targetIdx === -1 ? others.length : targetIdx + (mode === 'after' ? 1 : 0),
    );
  };

  onColumnAreaDrop = async (columnId: string, e: DragEvent): Promise<void> => {
    const entryId = this.draggedEntryId || e.dataTransfer?.getData(ENTRY_TYPE);
    this.clear();
    const column = this.#state.columns.find((c) => c.id === columnId);
    if (!entryId || !column) return;
    await this.#dropAt(
      entryId,
      columnId,
      column.entries.filter((item) => item.id !== entryId).length,
    );
  };

  /** Whether the entry would only change its place inside a column that is sorted. */
  #isFixed(entryId: string, columnId: string): boolean {
    return this.#sort.active && this.#state.findEntry(entryId)?.column.id === columnId;
  }

  async #dropAt(entryId: string, columnId: string, place: number): Promise<void> {
    if (this.#isFixed(entryId, columnId)) {
      this.#sort.explain();
      return;
    }
    const column = this.#state.columns.find((c) => c.id === columnId);
    if (!column) return;
    const position = this.#sort.active ? column.entries.length : place;
    if (this.#state.findEntry(entryId)) {
      await this.#state.moveEntry(entryId, columnId, position);
      return;
    }
    if (isSelfOrDescendantBoard(this.#tree(), entryId, this.#state.board.id)) return;
    await this.#state.receiveEntry(entryId, column, position);
  }

  onColumnDragStart = (columnId: string, e: DragEvent): void => {
    this.draggedColumnId = columnId;
    this.draggedEntryId = null;
    setActiveDrag({ kind: 'column', id: columnId, boardId: this.#state.board.id });
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(COLUMN_TYPE, columnId);
    }
  };

  onColumnDragOver = (targetId: string, side: 'left' | 'right'): void => {
    const activeId = this.#activeId('column');
    if (!activeId || activeId === targetId) return;
    if (!this.#state.columns.some((c) => c.id === activeId)) return;
    this.columnDropTarget = { columnId: targetId, side };
  };

  onColumnDrop = async (targetId: string, side: 'left' | 'right', e: DragEvent): Promise<void> => {
    const columnId = this.draggedColumnId || e.dataTransfer?.getData(COLUMN_TYPE);
    this.clear();
    if (!columnId || columnId === targetId) return;
    const others = this.#state.columns.filter((c) => c.id !== columnId);
    const targetIdx = others.findIndex((c) => c.id === targetId);
    await this.#state.moveColumn(
      columnId,
      targetIdx === -1 ? others.length : targetIdx + (side === 'right' ? 1 : 0),
    );
  };
}
