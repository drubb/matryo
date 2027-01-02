import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  convertContainer,
  createEntry,
  deleteEntry,
  duplicateEntry,
  getBoardDetail,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import { runBulkAction } from '../src/lib/server/bulk.js';
import { updateColumn } from '../src/lib/server/columns.js';
import { migrateAndSeed } from '../src/lib/server/db.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { listWork } from '../src/lib/server/my-work.js';
import { updateColumnSchema } from '../src/lib/server/schemas.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { addUser, openTestDb, UNDO_V23 } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let todo: string;
let doing: string;
let done: string;

const columnsOf = (boardId = ROOT_BOARD_ID) =>
  getBoardDetail(db, me, boardId).columns.map((c) => c.id);
const add = (columnId: string, title = 'Card') =>
  createEntry(db, me, columnId, { type: 'card', title }).id;
const addBoard = () => createEntry(db, me, todo, { type: 'board', title: 'Board' }).id;
const isDone = (id: string) => getEntry(db, me, id).isDone;
const doneAt = (id: string) =>
  (db.prepare('SELECT done_at FROM entries WHERE id = ?').get(id) as { done_at: string | null })
    .done_at;

beforeEach(() => {
  ({ db, me } = openTestDb());
  [todo, doing, done] = columnsOf();
});

describe('an entry that is done', () => {
  it('is marked by hand, wherever it is, and keeps the time', () => {
    const card = add(todo);
    const { revision } = getEntry(db, me, card);
    expect(updateEntry(db, me, card, { isDone: true })).toMatchObject({
      isDone: true,
      revision: revision + 1,
    });
    expect(doneAt(card)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);

    db.prepare(`UPDATE entries SET done_at = '2026-01-01 10:00:00' WHERE id = ?`).run(card);
    expect(updateEntry(db, me, card, { isDone: true }).revision).toBe(revision + 1);
    updateEntry(db, me, card, { columnId: done });
    expect(doneAt(card)).toBe('2026-01-01 10:00:00');
    updateEntry(db, me, card, { isDone: false });
    expect(isDone(card)).toBe(false);
  });

  it('can be of any type, and only stands for itself', () => {
    const board = addBoard();
    const inner = add(columnsOf(board)[0], 'Inner');
    updateEntry(db, me, board, { isDone: true, dueDate: '2026-01-01' });
    updateEntry(db, me, inner, { dueDate: '2026-01-01' });
    expect(getBoardDetail(db, me, board).board.isDone).toBe(true);
    expect(listWork(db, me).map((item) => item.title)).toEqual(['Inner']);
  });

  it('is left out of My work, also if it is assigned', () => {
    const card = add(todo);
    updateEntry(db, me, card, { assigneeIds: [me.id] });
    expect(listWork(db, me)).toHaveLength(1);
    updateEntry(db, me, card, { isDone: true });
    expect(listWork(db, me)).toEqual([]);
    expect(listWork(db, me, { includeDone: true })).toMatchObject([{ id: card, isDone: true }]);
  });

  it('can only be changed by people who can edit it', () => {
    const board = addBoard();
    const card = add(columnsOf(board)[0]);
    const guest = addUser(db, 'guest');
    setBoardMember(db, me, board, guest.id, 'viewer');
    expect(() => updateEntry(db, guest, card, { isDone: true })).toThrowError();
    expect(() => updateColumn(db, guest, columnsOf(board)[0], { marksDone: true })).toThrowError();
    expect(isDone(card)).toBe(false);
  });

  it('comes back from the trash and from an export as it was, but copies start again', () => {
    const card = add(done);
    restoreFromTrash(db, me, deleteEntry(db, me, card));
    expect(isDone(card)).toBe(true);
    expect(duplicateEntry(db, me, card).isDone).toBe(false);

    importWorkspace(db, me, JSON.parse(JSON.stringify(exportWorkspace(db, me))));
    const { columns } = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(columns.map((c) => c.marksDone)).toEqual([false, false, true]);
    expect(columns[2].entries.map((e) => e.isDone)).toEqual([true, false]);
  });

  it('can be one of several, which change together', () => {
    const ids = [add(todo, 'A'), add(doing, 'B')];
    runBulkAction(db, me, { action: 'done', ids, isDone: true });
    expect(ids.map(isDone)).toEqual([true, true]);
    runBulkAction(db, me, { action: 'done', ids, isDone: false });
    expect(ids.map(isDone)).toEqual([false, false]);
  });
});

describe('a column for what is done', () => {
  it('is the last one of boards with the usual columns', () => {
    const marks = (boardId?: string) =>
      getBoardDetail(db, me, boardId ?? ROOT_BOARD_ID).columns.map((c) => c.marksDone);
    expect(marks()).toEqual([false, false, true]);
    expect(marks(addBoard())).toEqual([false, false, true]);
  });

  it('marks what arrives, and takes the mark back on the way out', () => {
    const card = add(todo);
    expect(isDone(add(done, 'New'))).toBe(true);
    updateEntry(db, me, card, { columnId: done });
    expect(isDone(card)).toBe(true);
    updateEntry(db, me, card, { position: 0 });
    expect(isDone(card)).toBe(true);
    updateEntry(db, me, card, { columnId: doing });
    expect(isDone(card)).toBe(false);

    updateEntry(db, me, card, { isDone: true });
    updateEntry(db, me, card, { columnId: todo });
    expect(isDone(card)).toBe(true);
  });

  it('leaves the last word to the user', () => {
    const card = add(todo);
    updateEntry(db, me, card, { columnId: done, isDone: false });
    expect(isDone(card)).toBe(false);
    updateEntry(db, me, card, { isDone: true });
    updateEntry(db, me, card, { columnId: todo, isDone: true });
    expect(isDone(card)).toBe(true);
  });

  it('does not take the mark back when an entry leaves the board', () => {
    const board = addBoard();
    const card = add(done);
    updateEntry(db, me, card, { targetBoardId: board });
    expect(isDone(card)).toBe(true);
    updateEntry(db, me, add(todo), { columnId: columnsOf(board)[2] });
    expect(getBoardDetail(db, me, board).columns[2].entries[0].isDone).toBe(true);
  });

  it('changes entries that are there already only if that was asked for', () => {
    const open = add(doing, 'Open');
    const archived = add(doing, 'Archived');
    updateEntry(db, me, archived, { archived: true });
    expect(updateColumn(db, me, doing, { marksDone: true }).marksDone).toBe(true);
    expect(isDone(open)).toBe(false);
    updateColumn(db, me, doing, { marksDone: true, completeEntries: true });
    expect([open, archived].map(isDone)).toEqual([true, false]);
    expect(updateColumn(db, me, doing, { marksDone: false }).marksDone).toBe(false);
    expect(isDone(open)).toBe(true);

    expect(updateColumnSchema.safeParse({ completeEntries: true }).success).toBe(false);
    expect(updateColumnSchema.safeParse({ marksDone: false, completeEntries: true }).success).toBe(
      false,
    );
  });

  it('does not exist in collections', () => {
    const board = addBoard();
    convertContainer(db, me, board, { targetType: 'collection' });
    const [items] = getBoardDetail(db, me, board).columns;
    expect(items.marksDone).toBe(false);
    expect(() => updateColumn(db, me, items.id, { marksDone: true })).toThrowError('columns');
  });
});

describe('schema v23', () => {
  it('marks nothing on boards that exist', () => {
    const card = add(done);
    db.exec(UNDO_V23);
    migrateAndSeed(db);
    expect(getBoardDetail(db, me, ROOT_BOARD_ID).columns.some((c) => c.marksDone)).toBe(false);
    expect(isDone(card)).toBe(false);
  });
});
