import { m } from '#lib/paraglide/messages.js';
import { personName } from './people.js';
import type { BoardTreeColumn, BoardTreeNode, EntryType } from './types.js';

export type EntryDropMode = 'before' | 'after' | 'nest';

export interface EntryDropTarget {
  columnId: string;
  entryId: string | null; // null = append at end of column
  mode: EntryDropMode;
}

export interface ColumnDropTarget {
  columnId: string;
  side: 'left' | 'right';
}

export interface ActiveDrag {
  kind: 'entry' | 'column';
  id: string;
  boardId?: string;
}

export type SidebarDropTarget =
  | {
      kind: 'board';
      id: string;
      mode: 'nest' | 'before' | 'after';
      columnId: string | null;
      position: number;
    }
  | {
      kind: 'column';
      id: string;
      boardId: string;
      mode: 'into' | 'before' | 'after';
      position: number;
    };

export type KeyboardDragZone = 'board' | 'sidebar';

export interface KeyboardDragItem {
  kind: 'entry' | 'column';
  id: string;
  title: string;
  entryType?: EntryType;
  origin: KeyboardDragZone;
  originBoardId: string;
  originColumnId: string | null;
  originIndex: number;
}

export interface KeyboardDragBridge {
  /** Move/preview an entry or column on the active board canvas. Return true if handled. */
  enterFromSidebar: (item: KeyboardDragItem) => boolean;
  /** Handle an arrow key while active drag is in the 'board' zone. Returns true if consumed. */
  handleBoardArrow: (key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight') => boolean;
  /** Commit the active board-zone drag drop (Enter / Space). */
  commitBoardDrop: () => Promise<void>;
  /** Cancel and revert any optimistic board-zone preview (Escape). */
  cancelBoardDrag: () => void;
  /** Restore focus to the originating board/column handle after cancel or drop. */
  focusBoardHandle: (kind: 'entry' | 'column', id: string) => void;
}

/**
 * Call this before saving a drop. The result tells whether the user has focused something else in
 * the meantime, so that the focus is not taken away from there.
 */
export function watchFocus(): () => boolean {
  const before = document.activeElement;
  return () => {
    const now = document.activeElement;
    // Moving the focused handle within the page can leave nothing but the body focused.
    return now !== null && now !== before && now !== document.body;
  };
}

export interface KeyboardDragController {
  readonly active: KeyboardDragItem | null;
  readonly zone: KeyboardDragZone | null;
  readonly sidebarDropTarget: SidebarDropTarget | null;
  start: (item: KeyboardDragItem) => void;
  isActive: (kind: 'entry' | 'column', id: string) => boolean;
  registerBoardBridge: (bridge: KeyboardDragBridge) => () => void;
  enterSidebarFromBoard: (item: KeyboardDragItem) => void;
  cancel: (options?: { restoreFocus?: boolean }) => Promise<void>;
  commit: () => Promise<void>;
  announce: (message: string) => void;
}

export const KEYBOARD_DND_CONTEXT = Symbol('matryo-keyboard-dnd');

export interface MoveBoardOption {
  id: string;
  type: 'board' | 'collection';
  label: string;
  columns: Array<{ id: string; title: string; marksDone: boolean }>;
}

let currentActiveDrag: ActiveDrag | null = null;

export function setActiveDrag(drag: ActiveDrag | null): void {
  currentActiveDrag = drag;
}

export function getActiveDrag(): ActiveDrag | null {
  return currentActiveDrag;
}

function containsBoard(node: BoardTreeNode, targetId: string): boolean {
  if (node.id === targetId) return true;
  for (const col of node.columns) {
    for (const child of col.boards) {
      if (containsBoard(child, targetId)) return true;
    }
  }
  for (const child of node.children) {
    if (containsBoard(child, targetId)) return true;
  }
  return false;
}

export function findBoardNode(nodes: BoardTreeNode[], id: string): BoardTreeNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    for (const col of node.columns) {
      const found = findBoardNode(col.boards, id);
      if (found) return found;
    }
    const foundChild = findBoardNode(node.children, id);
    if (foundChild) return foundChild;
  }
  return null;
}

export interface LocatedBoard {
  node: BoardTreeNode;
  parentBoard: BoardTreeNode | null;
  parentColumn: BoardTreeColumn | null;
  siblings: BoardTreeNode[];
  index: number;
}

export function locateBoardInTree(
  nodes: BoardTreeNode[],
  id: string,
  parentBoard: BoardTreeNode | null = null,
  parentColumn: BoardTreeColumn | null = null,
): LocatedBoard | null {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.id === id) {
      return { node, parentBoard, parentColumn, siblings: nodes, index: i };
    }
    for (const col of node.columns) {
      const hit = locateBoardInTree(col.boards, id, node, col);
      if (hit) return hit;
    }
    const childHit = locateBoardInTree(node.children, id, node, null);
    if (childHit) return childHit;
  }
  return null;
}

export interface LocatedColumn {
  column: BoardTreeColumn;
  board: BoardTreeNode;
  siblings: BoardTreeColumn[];
  index: number;
}

export function locateColumnInTree(nodes: BoardTreeNode[], colId: string): LocatedColumn | null {
  for (const node of nodes) {
    for (let i = 0; i < node.columns.length; i++) {
      const col = node.columns[i];
      if (col.id === colId) {
        return { column: col, board: node, siblings: node.columns, index: i };
      }
      const hit = locateColumnInTree(col.boards, colId);
      if (hit) return hit;
    }
    const childHit = locateColumnInTree(node.children, colId);
    if (childHit) return childHit;
  }
  return null;
}

/**
 * Collects boards and collections the user can move something to, optionally excluding boards and
 * their descendants. Set `ownerId` for items on a shared board, which cannot leave their owner.
 */
export function collectMoveBoardOptions(
  tree: BoardTreeNode[],
  excludeIds: string[] = [],
  ownerId: number | null = null,
): MoveBoardOption[] {
  const out: MoveBoardOption[] = [];

  function walk(nodes: BoardTreeNode[], prefix: string, insideExcluded: boolean) {
    for (const n of nodes) {
      const nowExcluded = insideExcluded || excludeIds.includes(n.id);
      const rootLabel = n.owner
        ? m.title_shared_by_person({ title: n.title, person: personName(n.owner) })
        : n.title;
      const nextPrefix = prefix ? `${prefix} / ${n.title}` : rootLabel;
      const isAllowed = n.access !== 'viewer' && (ownerId === null || n.owner?.id === ownerId);
      if (!nowExcluded && isAllowed) {
        out.push({
          id: n.id,
          type: n.type,
          label: nextPrefix,
          columns: n.columns.map(({ id, title, marksDone }) => ({ id, title, marksDone })),
        });
      }
      for (const col of n.columns) {
        walk(col.boards, nextPrefix, nowExcluded);
      }
      walk(n.children, nextPrefix, nowExcluded);
    }
  }

  walk(tree, '', false);
  return out;
}

/** Returns true if `targetBoardId` is equal to or nested inside `ancestorBoardId`. */
export function isSelfOrDescendantBoard(
  tree: BoardTreeNode[],
  ancestorBoardId: string,
  targetBoardId: string,
): boolean {
  if (ancestorBoardId === targetBoardId) return true;
  const ancestor = findBoardNode(tree, ancestorBoardId);
  if (!ancestor) return false;
  return containsBoard(ancestor, targetBoardId);
}

export interface SidebarDropStop {
  target: SidebarDropTarget;
  label: string;
}

/**
 * Builds the ordered list of valid keyboard drop stops corresponding to the visible sidebar tree rows.
 * Pass `visibleBoardIds` / `visibleColumnIds` collected from rendered DOM nodes so collapsed or filtered
 * rows are skipped cleanly.
 */
export function buildSidebarDropStops(
  tree: BoardTreeNode[],
  item: KeyboardDragItem,
  visibleBoardIds?: Set<string>,
  visibleColumnIds?: Set<string>,
): SidebarDropStop[] {
  const stops: SidebarDropStop[] = [];
  const isContainerDrag =
    item.kind === 'entry' && (item.entryType === 'board' || item.entryType === 'collection');

  function walk(nodes: BoardTreeNode[]) {
    for (const node of nodes) {
      const selfOrDesc = isContainerDrag && isSelfOrDescendantBoard(tree, item.id, node.id);

      if (item.kind === 'entry' && !selfOrDesc) {
        const isVisible = !visibleBoardIds || visibleBoardIds.has(node.id);
        if (isVisible) {
          if (node.canManage && node.parentColumnId && node.id !== item.id) {
            stops.push({
              target: {
                kind: 'board',
                id: node.id,
                mode: 'before',
                columnId: node.parentColumnId,
                position: node.position,
              },
              label: m.before_title({ title: node.title }),
            });
          }
          if (node.access !== 'viewer') {
            stops.push({
              target: {
                kind: 'board',
                id: node.id,
                mode: 'nest',
                columnId: node.parentColumnId,
                position: node.position,
              },
              label: m.inside_title({ title: node.title }),
            });
          }
          if (node.canManage && node.parentColumnId && node.id !== item.id) {
            stops.push({
              target: {
                kind: 'board',
                id: node.id,
                mode: 'after',
                columnId: node.parentColumnId,
                position: node.position + 1,
              },
              label: m.after_title({ title: node.title }),
            });
          }
        }
      }

      if (!selfOrDesc) {
        for (const col of node.columns) {
          const isColVisible = !visibleColumnIds || visibleColumnIds.has(col.id);
          if (isColVisible && node.access !== 'viewer') {
            if (item.kind === 'column') {
              if (col.boardId === item.originBoardId && col.id !== item.id) {
                stops.push({
                  target: {
                    kind: 'column',
                    id: col.id,
                    boardId: col.boardId,
                    mode: 'before',
                    position: col.position,
                  },
                  label: m.before_column_title({ title: col.title }),
                });
                stops.push({
                  target: {
                    kind: 'column',
                    id: col.id,
                    boardId: col.boardId,
                    mode: 'after',
                    position: col.position + 1,
                  },
                  label: m.after_column_title({ title: col.title }),
                });
              }
            } else {
              stops.push({
                target: {
                  kind: 'column',
                  id: col.id,
                  boardId: col.boardId,
                  mode: 'into',
                  position: col.position,
                },
                label: m.into_column_of_board({ column: col.title, board: node.title }),
              });
            }
          }
          walk(col.boards);
        }
        walk(node.children);
      }
    }
  }

  walk(tree);
  return stops;
}

export function sameSidebarTarget(
  a: SidebarDropTarget | null,
  b: SidebarDropTarget | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.kind === b.kind && a.id === b.id && a.mode === b.mode;
}
