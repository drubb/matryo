import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { groupWork } from '../src/lib/my-work.js';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, deleteEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { createLabel } from '../src/lib/server/labels.js';
import { removeBoardMember, setBoardMember } from '../src/lib/server/members.js';
import { listWork } from '../src/lib/server/my-work.js';
import type { WorkItem } from '../src/lib/types.js';
import { addUser, openTestDb } from './helpers.js';

const DUE = '2026-12-28';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
/** Home > Outer > Shared > Inner, with a due card on each of them. */
let outer: string;
let shared: string;
let inner: string;
let outerCard: string;
let sharedCard: string;
let innerCard: string;

const add = (parent: string, title: string, type: 'card' | 'board' | 'collection' = 'card') =>
  createEntry(db, me, getBoardDetail(db, me, parent).columns[0].id, { type, title }).id;
const addDue = (parent: string, title: string) => {
  const id = add(parent, title);
  updateEntry(db, me, id, { dueDate: DUE });
  return id;
};
const titles = (actor: Actor) => listWork(db, actor).map((item) => item.title);
const find = (actor: Actor, id: string) => listWork(db, actor).find((item) => item.id === id);

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  outer = add(ROOT_BOARD_ID, 'Outer', 'board');
  shared = add(outer, 'Shared', 'board');
  inner = add(shared, 'Inner', 'board');
  outerCard = addDue(outer, 'Outer card');
  sharedCard = addDue(shared, 'Shared card');
  innerCard = addDue(inner, 'Inner card');
});

describe('listWork', () => {
  it('collects due entries from all boards and leaves out the rest', () => {
    add(outer, 'No date');
    updateEntry(db, me, inner, { dueDate: '2026-12-01' });
    expect(titles(me)).toEqual(['Inner', 'Inner card', 'Outer card', 'Shared card']);
    expect(titles(guest)).toEqual([]);
    expect(find(me, sharedCard)).toMatchObject({
      boardId: shared,
      location: 'Home › To Do › Outer › To Do › Shared › To Do',
      isShared: false,
      isAssigned: false,
    });
    expect(find(me, inner)).toMatchObject({ boardId: inner, type: 'board' });
  });

  it.each(['viewer', 'editor'] as const)('shows a %s what is on the shared board', (role) => {
    setBoardMember(db, me, shared, guest.id, role);
    expect(titles(guest)).toEqual(['Inner card', 'Shared card']);
    expect(find(me, sharedCard)?.isShared).toBe(true);
    expect(find(me, outerCard)?.isShared).toBe(false);

    removeBoardMember(db, me, shared, guest.id);
    expect(titles(guest)).toEqual([]);
  });

  it('does not reveal what is around a shared board', () => {
    setBoardMember(db, me, shared, guest.id, 'viewer');
    updateEntry(db, me, shared, { dueDate: DUE });
    expect(find(guest, shared)).toMatchObject({ boardId: shared, location: null, isShared: true });
    expect(find(guest, sharedCard)?.location).toBe('Shared › To Do');
    expect(find(guest, innerCard)?.location).toBe('Shared › To Do › Inner › To Do');
    expect(JSON.stringify(listWork(db, guest))).not.toMatch(/Outer|Home/);
  });

  it('adds what is assigned to the user without a due date', () => {
    setBoardMember(db, me, shared, guest.id, 'viewer');
    const task = add(shared, 'Task');
    updateEntry(db, me, task, { assigneeIds: [guest.id] });
    expect(find(guest, task)).toMatchObject({ dueDate: null, isAssigned: true });
    expect(find(me, task)).toBeUndefined();

    updateEntry(db, me, sharedCard, { assigneeIds: [me.id, guest.id] });
    expect(titles(me).filter((title) => title === 'Shared card')).toHaveLength(1);
    expect(find(me, sharedCard)?.assignees.map((p) => p.username)).toEqual(['guest', 'me']);
  });

  it('leaves out archived and deleted entries, also inside archived boards', () => {
    setBoardMember(db, me, shared, guest.id, 'viewer');
    updateEntry(db, me, sharedCard, { archived: true });
    expect(titles(guest)).toEqual(['Inner card']);
    // The guest cannot see the board that is archived here
    updateEntry(db, me, outer, { archived: true });
    expect([titles(me), titles(guest)]).toEqual([[], []]);

    updateEntry(db, me, outer, { archived: false });
    deleteEntry(db, me, inner);
    expect([titles(me), titles(guest)]).toEqual([['Outer card'], []]);
  });

  it('shows labels of the owner to members', () => {
    setBoardMember(db, me, shared, guest.id, 'viewer');
    const label = createLabel(db, me, { name: 'Urgent', color: 'red' });
    updateEntry(db, me, sharedCard, { labelIds: [label.id] });
    expect(find(guest, sharedCard)?.labels).toEqual([
      { id: label.id, name: 'Urgent', color: 'red' },
    ]);
  });

  it('includes Home, which has no location, and hides the column of collections', () => {
    updateEntry(db, me, ROOT_BOARD_ID, { dueDate: '2026-12-01' });
    expect(listWork(db, me)[0]).toMatchObject({ id: 'root', boardId: 'root', location: null });
    const collection = add(ROOT_BOARD_ID, 'Reading', 'collection');
    expect(find(me, addDue(collection, 'Book'))?.location).toBe('Home › To Do › Reading');
  });
});

describe('groupWork', () => {
  const NOW = new Date(2026, 11, 28, 23, 30);
  const item = (title: string, dueDate: string | null, more: Partial<WorkItem> = {}) =>
    ({ title, dueDate, isShared: false, isAssigned: false, ...more }) as WorkItem;
  const summary = (...args: Parameters<typeof groupWork>) =>
    groupWork(...args).map((group) => [group.id, group.items.map((i) => i.title).join(' ')]);

  it('groups by local calendar day and leaves out empty groups', () => {
    const items = [
      item('a', '2026-12-27'),
      item('b', '2026-12-28'),
      item('c', '2026-12-29'),
      item('d', '2027-01-04'),
      item('e', '2027-01-05'),
      item('f', null, { isAssigned: true }),
    ];
    expect(summary(items, 'all', NOW)).toEqual([
      ['overdue', 'a'],
      ['today', 'b'],
      ['soon', 'c d'],
      ['later', 'e'],
      ['undated', 'f'],
    ]);
    expect(summary(items.slice(1, 3), 'all', new Date(2026, 11, 29))).toEqual([
      ['overdue', 'b'],
      ['today', 'c'],
    ]);
  });

  it('can limit shared boards to what is assigned to the user', () => {
    const items = [
      item('private', '2026-12-28'),
      item('others', '2026-12-28', { isShared: true }),
      item('mine', '2026-12-28', { isShared: true, isAssigned: true }),
    ];
    expect(summary(items, 'all', NOW)).toEqual([['today', 'private others mine']]);
    expect(summary(items, 'assigned', NOW)).toEqual([['today', 'private mine']]);
  });
});
