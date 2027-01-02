import { describe, expect, it } from 'vitest';
import { matchesFilter, type BoardFilterCriteria } from '../src/lib/board-filter.svelte.js';
import { formatDueDate, getDueState } from '../src/lib/due-date.js';
import type { EntrySummary } from '../src/lib/types.js';

const NOW = new Date(2026, 11, 28, 23, 30);

describe('due dates', () => {
  it('compares calendar days, also late in the evening and across the new year', () => {
    expect(getDueState('2026-12-27', NOW)).toBe('overdue');
    expect(getDueState('2026-12-28', NOW)).toBe('today');
    expect(getDueState('2027-01-04', NOW)).toBe('soon');
    expect(getDueState('2027-01-05', NOW)).toBe('later');
  });

  it('shows the year only if it differs from the current one', () => {
    expect(formatDueDate('2026-12-31', NOW)).toBe('Dec 31');
    expect(formatDueDate('2027-01-01', NOW)).toBe('Jan 1, 2027');
  });
});

describe('matchesFilter', () => {
  const entry = {
    title: 'Release notes',
    description: '',
    summary: { plainSnippet: 'Write the changelog' },
    url: 'https://example.com/post',
    labelIds: ['a', 'b'],
    dueDate: '2026-12-28',
    isDone: false,
    assignees: [{ id: 7, username: 'ada', displayName: '' }],
  } as unknown as EntrySummary;
  const matches = (criteria: Partial<BoardFilterCriteria>, target = entry) =>
    matchesFilter(
      target,
      {
        text: '',
        labelIds: [],
        due: 'any',
        status: 'any',
        person: 'any',
        votes: 'any',
        ...criteria,
      },
      NOW,
    );

  it('finds cards and links with and without votes', () => {
    const card = { ...entry, type: 'card', voteCount: 0 } as EntrySummary;
    const voted = { ...card, type: 'link', voteCount: 2 } as EntrySummary;
    const board = { ...card, type: 'board' } as EntrySummary;
    const found = (votes: BoardFilterCriteria['votes']) =>
      [card, voted, board].map((target) => matches({ votes }, target));
    expect(found('voted')).toEqual([false, true, false]);
    expect(found('unvoted')).toEqual([true, false, false]);
    expect(found('any')).toEqual([true, true, true]);
  });

  it('searches title, text and URL', () => {
    expect(matches({ text: ' RELEASE ' })).toBe(true);
    expect(matches({ text: 'changelog' })).toBe(true);
    expect(matches({ text: 'example.com' })).toBe(true);
    expect(matches({ text: 'missing' })).toBe(false);
  });

  it('accepts any of the chosen labels, but needs every kind of criterion to match', () => {
    expect(matches({ labelIds: ['b', 'c'] })).toBe(true);
    expect(matches({ labelIds: ['c'] })).toBe(false);
    expect(matches({ labelIds: ['a'], text: 'missing' })).toBe(false);
  });

  it('filters by person', () => {
    const unassigned = { ...entry, assignees: [] };
    expect(matches({ person: '7' })).toBe(true);
    expect(matches({ person: '8' })).toBe(false);
    expect(matches({ person: '7' }, unassigned)).toBe(false);
    expect(matches({ person: 'none' })).toBe(false);
    expect(matches({ person: 'none' }, unassigned)).toBe(true);
  });

  it('filters by due date', () => {
    const undated = { ...entry, dueDate: null };
    const overdue = { ...entry, dueDate: '2026-12-01' };
    expect(matches({ due: 'week' })).toBe(true);
    expect(matches({ due: 'overdue' })).toBe(false);
    expect(matches({ due: 'overdue' }, overdue)).toBe(true);
    expect(matches({ due: 'none' }, undated)).toBe(true);
    expect(matches({ due: 'week' }, undated)).toBe(false);
  });

  it('filters by status, and does not count as due what is done', () => {
    const done = { ...entry, dueDate: '2026-12-01', isDone: true };
    const found = (criteria: Partial<BoardFilterCriteria>) => matches(criteria, done);
    expect(found({})).toBe(true);
    expect(found({ status: 'open' })).toBe(false);
    expect(found({ status: 'done' })).toBe(true);
    expect(matches({ status: 'open' })).toBe(true);
    expect(matches({ status: 'done' })).toBe(false);
    expect(found({ due: 'overdue' })).toBe(false);
    expect(found({ due: 'week' })).toBe(false);
    expect(found({ due: 'week', status: 'done' })).toBe(true);
    expect(found({ due: 'none' })).toBe(false);
  });
});
