import type { BoardTreeColumn, BoardTreeNode } from './types.js';

/**
 * Filters a board tree by case-insensitive substring match on board, collection, and column titles.
 * Always preserves ancestor containers and columns for any matching descendant.
 */
export function filterBoardTree(nodes: BoardTreeNode[], rawQuery: string): BoardTreeNode[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return nodes;

  const filterBoard = (node: BoardTreeNode): BoardTreeNode | null => {
    const boardMatches = node.title.toLowerCase().includes(query);
    const matchingColumns: BoardTreeColumn[] = [];
    const matchingChildren: BoardTreeNode[] = [];

    for (const col of node.columns) {
      const colMatches = col.title.toLowerCase().includes(query);
      const matchingBoards: BoardTreeNode[] = [];

      for (const child of col.boards) {
        const filtered = filterBoard(child);
        if (filtered) matchingBoards.push(filtered);
      }

      if (colMatches || matchingBoards.length > 0) {
        matchingColumns.push({
          ...col,
          boards: matchingBoards,
        });
      }
    }

    for (const child of node.children) {
      const filtered = filterBoard(child);
      if (filtered) matchingChildren.push(filtered);
    }

    if (boardMatches || matchingColumns.length > 0 || matchingChildren.length > 0) {
      return {
        ...node,
        columns: matchingColumns,
        children: matchingChildren,
      };
    }

    return null;
  };

  const result: BoardTreeNode[] = [];
  for (const node of nodes) {
    const filtered = filterBoard(node);
    if (filtered) result.push(filtered);
  }
  return result;
}
