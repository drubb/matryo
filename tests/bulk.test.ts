import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { createColumn } from '../src/lib/server/columns.js';
import { runBulkAction } from '../src/lib/server/bulk.js';
import { createLabel } from '../src/lib/server/labels.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { listTrash, restoreAllFromTrash } from '../src/lib/server/trash.js';
import type { BulkPayload } from '../src/lib/types.js';
import { bulkSchema } from '../src/lib/server/schemas.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let ann: Actor;
let ids: string[];

const columnsOf = (boardId: string, actor = me) => getBoardDetail(db, actor, boardId).columns;
const add = (title: string, type: 'card' | 'board' | 'collection' = 'card', actor = me) =>
  createEntry(db, actor, columnsOf(ROOT_BOARD_ID, actor)[0].id, { type, title }).id;
const run = (payload: BulkPayload, actor = me) =>
  runBulkAction(db, actor, bulkSchema.parse(payload));
const titles = (boardId = ROOT_BOARD_ID, column = 0) =>
  columnsOf(boardId)[column].entries.map((e) => e.title);

beforeEach(() => {
  ({ db, me } = openTestDb());
  ann = addUser(db, 'ann');
  ids = ['A', 'B', 'C', 'D', 'E'].map((title) => add(title));
});

describe('actions for several entries', () => {
  it('moves entries and keeps their order', () => {
    const [, second] = columnsOf(ROOT_BOARD_ID);
    run({ action: 'move', ids: [ids[0], ids[2], ids[4]], columnId: second.id });
    expect(titles()).toEqual(['B', 'D']);
    expect(titles(ROOT_BOARD_ID, 1)).toEqual(['A', 'C', 'E']);
    // To the end of the column they are in
    run({ action: 'move', ids: [ids[0], ids[2]], columnId: second.id });
    expect(titles(ROOT_BOARD_ID, 1)).toEqual(['E', 'A', 'C']);

    const collection = add('Links', 'collection');
    run({ action: 'move', ids: [ids[1], ids[3]], targetBoardId: collection });
    expect(titles(collection)).toEqual(['B', 'D']);
    expect(bulkSchema.safeParse({ action: 'move', ids }).success).toBe(false);
  });

  it('changes nothing if one entry is refused', () => {
    const board = add('Board', 'board');
    const [column] = columnsOf(board);
    expect(() => run({ action: 'move', ids: [ids[0], board], columnId: column.id })).toThrow(
      'into itself',
    );
    expect(() => run({ action: 'delete', ids: [ids[0], 'missing'] })).toThrow('not found');
    const foreign = add('Private', 'card', ann);
    expect(() => run({ action: 'archive', ids: [ids[0], foreign] })).toThrow('not found');
    expect(titles()).toEqual(['A', 'B', 'C', 'D', 'E', 'Board']);
    expect(listTrash(db, me)).toEqual([]);
  });

  it('adds and removes labels without touching others', () => {
    const [red, blue, green] = (['red', 'blue', 'green'] as const).map(
      (color) => createLabel(db, me, { name: color, color }).id,
    );
    updateEntry(db, me, ids[0], { labelIds: [red, green] });
    run({ action: 'label', ids: ids.slice(0, 2), add: [blue], remove: [red] });
    const [a, b] = columnsOf(ROOT_BOARD_ID)[0].entries;
    expect(a.labelIds.toSorted()).toEqual([blue, green].toSorted());
    expect(b.labelIds).toEqual([blue]);
    const foreign = createLabel(db, ann, { name: 'x', color: 'red' }).id;
    expect(() => run({ action: 'label', ids, add: [foreign] })).toThrow('Label not found');
  });

  it('sets and removes due dates', () => {
    run({ action: 'due', ids, dueDate: '2030-05-01' });
    run({ action: 'due', ids: ids.slice(1), dueDate: null });
    expect(columnsOf(ROOT_BOARD_ID)[0].entries.map((e) => e.dueDate ?? null)).toEqual([
      '2030-05-01',
      null,
      null,
      null,
      null,
    ]);
  });

  it('brings archived and deleted entries back to where they were', () => {
    // In any order, for example that in which they were selected
    const some = [ids[3], ids[0], ids[1]];
    run({ action: 'archive', ids: some });
    expect(titles()).toEqual(['C', 'E']);
    run({ action: 'unarchive', ids: some });
    expect(titles()).toEqual(['A', 'B', 'C', 'D', 'E']);

    const { trashIds } = run({ action: 'delete', ids: some });
    expect(titles()).toEqual(['C', 'E']);
    expect(() => restoreAllFromTrash(db, ann, trashIds!)).toThrow('no longer in the trash');
    expect(restoreAllFromTrash(db, me, trashIds!)).toBe(3);
    expect(titles()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('asks once before entries get a new owner', () => {
    const board = add('Of Ann', 'board', ann);
    setBoardMember(db, ann, board, me.id, 'editor');
    const columnId = createColumn(db, ann, board, 'Inbox').id;
    const move = { action: 'move', ids: ids.slice(0, 2), columnId } as const;
    expect(() => run(move)).toThrow('If you move 2 entries there, they belong to ann too');
    expect(titles()).toHaveLength(5);
    run({ ...move, transferOwnership: true });
    expect(
      columnsOf(board)
        .at(-1)!
        .entries.map((e) => e.title),
    ).toEqual(['A', 'B']);
    // From here, only Ann can move them out again
    const [home] = columnsOf(ROOT_BOARD_ID);
    expect(() => run({ ...move, columnId: home.id, transferOwnership: true })).toThrow(
      'Only the owner',
    );
    setBoardMember(db, ann, board, me.id, 'viewer');
    expect(() => run({ action: 'due', ids: move.ids, dueDate: null })).toThrow();
  });
});
