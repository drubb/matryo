import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardSort, sortEntries, type SortOrder } from '../src/lib/board-sort.svelte.js';
import type { EntrySummary } from '../src/lib/types.js';

const entry = (
  title: string,
  dueDate: string | null,
  createdAt: string,
  updatedAt: string,
  voteCount = 0,
) => ({ title, dueDate, isDone: false, createdAt, updatedAt, voteCount }) as EntrySummary;

const ENTRIES = [
  entry('Step 10', null, '2026-01-02 10:00:00', '2026-03-01 10:00:00'),
  entry('step 2', '2026-12-31', '2026-01-03 10:00:00', '2026-01-03 10:00:00'),
  entry('Ärger', null, '2026-01-01 10:00:00', '2026-02-01 10:00:00'),
  entry('Bus', '2026-02-01', '2026-01-03 10:00:00', '2026-01-04 10:00:00', 2),
];

describe('sorting a board', () => {
  it.each<[SortOrder, string[]]>([
    ['manual', ['Step 10', 'step 2', 'Ärger', 'Bus']],
    ['due', ['Bus', 'step 2', 'Step 10', 'Ärger']],
    ['title', ['Ärger', 'Bus', 'step 2', 'Step 10']],
    ['newest', ['step 2', 'Bus', 'Step 10', 'Ärger']],
    ['oldest', ['Ärger', 'Step 10', 'step 2', 'Bus']],
    ['changed', ['Step 10', 'Ärger', 'Bus', 'step 2']],
    ['votes', ['Bus', 'Step 10', 'step 2', 'Ärger']],
  ])('by %s', (order, titles) => {
    expect(sortEntries(ENTRIES, order).map((e) => e.title)).toEqual(titles);
  });

  it('puts what is done after what is still due', () => {
    const done = { ...entry('Paid', '2025-01-01', '', ''), isDone: true };
    expect(sortEntries([done, ...ENTRIES], 'due').at(-1)?.title).toBe('Paid');
  });

  describe('is remembered', () => {
    const stored = new Map<string, string>();
    beforeEach(() => {
      stored.clear();
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
      });
    });
    afterEach(() => vi.unstubAllGlobals());

    const orderOf = (boardId: string) => {
      const sort = new BoardSort(boardId);
      sort.load();
      return sort.order;
    };

    it('for each board, until the manual order is back', () => {
      new BoardSort('a').order = 'due';
      new BoardSort('b').order = 'title';
      expect(['a', 'b', 'c'].map(orderOf)).toEqual(['due', 'title', 'manual']);
      new BoardSort('a').order = 'manual';
      expect([...stored.values()]).toEqual(['[["b","title"]]']);
    });

    it('for the boards that were sorted last, and ignores anything unknown', () => {
      for (let i = 0; i < 105; i++) new BoardSort(`board-${i}`).order = 'due';
      expect([4, 5, 104].map((i) => orderOf(`board-${i}`))).toEqual(['manual', 'due', 'due']);
      for (const value of ['nonsense', '{}', '[["a","color"],null,1]']) {
        stored.set('matryo-board-sort', value);
        expect(orderOf('a')).toBe('manual');
      }
    });
  });
});
