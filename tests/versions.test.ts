import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, deleteEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { canReadUpload, registerUpload } from '../src/lib/server/upload-access.js';
import { collectReferencedUploads } from '../src/lib/server/uploads.js';
import { deleteVersions, listVersions, MAX_VERSIONS } from '../src/lib/server/versions.js';
import { diffLines } from '../src/lib/text-diff.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let ann: Actor;

beforeEach(() => {
  ({ db, me } = openTestDb());
  ann = addUser(db, 'ann');
});

const columnOf = (boardId: string, actor = me) => getBoardDetail(db, actor, boardId).columns[0].id;
const add = (boardId: string, title: string, type: 'card' | 'board' = 'card', description = '') =>
  createEntry(db, me, columnOf(boardId), { type, title, description }).id;
/** Moves everything in the history into the past, so the next change is not merged. */
const wait = (minutes = 11) =>
  db
    .prepare(`UPDATE entry_versions SET created_at = datetime(created_at, ?)`)
    .run(`-${minutes} minutes`);
const titles = (actor: Actor, id: string) => listVersions(db, actor, id).map((v) => v.title);

describe('earlier versions', () => {
  it('keeps texts, but not other fields', () => {
    const id = add(ROOT_BOARD_ID, 'One', 'card', 'First text');
    updateEntry(db, me, id, { dueDate: '2030-01-01' });
    updateEntry(db, me, id, { title: 'One' });
    expect(listVersions(db, me, id)).toEqual([]);

    updateEntry(db, me, id, { description: 'Second text' });
    expect(listVersions(db, me, id)).toEqual([
      {
        id: expect.any(Number),
        title: 'One',
        description: 'First text',
        url: null,
        replacedAt: expect.any(String),
        replacedBy: 'me',
        tokenName: null,
      },
    ]);
  });

  it('merges changes by the same person, but not those with a token', () => {
    const id = add(ROOT_BOARD_ID, '1');
    updateEntry(db, me, id, { title: '2' });
    updateEntry(db, me, id, { title: '3' });
    expect(titles(me, id)).toEqual(['1']);

    updateEntry(db, { ...me, tokenName: 'Claude' }, id, { title: '4' });
    updateEntry(db, { ...me, tokenName: 'Claude' }, id, { title: '5' });
    updateEntry(db, me, id, { title: '6' });
    expect(listVersions(db, me, id).map((v) => [v.title, v.tokenName])).toEqual([
      ['5', null],
      ['3', 'Claude'],
      ['1', null],
    ]);
    wait();
    updateEntry(db, me, id, { title: '7' });
    expect(titles(me, id)).toEqual(['6', '5', '3', '1']);
  });

  it('keeps a limited number', () => {
    const id = add(ROOT_BOARD_ID, '0');
    for (let i = 1; i <= MAX_VERSIONS + 5; i++) {
      updateEntry(db, me, id, { title: String(i) });
      wait();
    }
    const kept = titles(me, id);
    expect(kept).toHaveLength(MAX_VERSIONS);
    expect(kept[0]).toBe(String(MAX_VERSIONS + 4));
  });

  it('shows members only what they could see', () => {
    const board = add(ROOT_BOARD_ID, 'Shared', 'board');
    const id = add(board, 'Before sharing');
    updateEntry(db, me, id, { title: 'Shared from here' });
    wait();
    setBoardMember(db, me, board, ann.id, 'editor');
    db.exec(`UPDATE board_members SET created_at = datetime('now', '-5 minutes')`);
    updateEntry(db, ann, id, { title: 'By Ann' });
    expect(titles(ann, id)).toEqual(['Shared from here']);
    expect(titles(me, id)).toEqual(['Shared from here', 'Before sharing']);

    // Written while Ann could not see the entry, although she has been on the board all the time
    const other = add(ROOT_BOARD_ID, 'Private');
    updateEntry(db, me, other, { title: 'Public' });
    updateEntry(db, me, other, { targetBoardId: board });
    expect(titles(ann, other)).toEqual([]);
    expect(titles(me, other)).toEqual(['Private']);

    expect(() => deleteVersions(db, ann, id)).toThrow('Only the owner');
    setBoardMember(db, me, board, ann.id, 'viewer');
    expect(() => listVersions(db, ann, id)).toThrow();
  });

  it('starts again when an entry gets a new owner', () => {
    const board = createEntry(db, ann, columnOf(ROOT_BOARD_ID, ann), {
      type: 'board',
      title: 'Of Ann',
    }).id;
    setBoardMember(db, ann, board, me.id, 'editor');
    const id = add(ROOT_BOARD_ID, 'Private');
    updateEntry(db, me, id, { title: 'Public' });
    updateEntry(db, me, id, { targetBoardId: board, transferOwnership: true });
    expect(titles(ann, id)).toEqual([]);
  });

  it('survives the trash, but hides itself from people who came later', () => {
    const board = add(ROOT_BOARD_ID, 'Board', 'board');
    const id = add(board, 'Old');
    setBoardMember(db, me, board, ann.id, 'editor');
    db.exec(`UPDATE board_members SET created_at = datetime('now', '-5 minutes')`);
    updateEntry(db, ann, id, { title: 'New' });
    const undo = () => restoreFromTrash(db, me, deleteEntry(db, me, id));
    undo();
    expect(titles(ann, id)).toEqual(['Old']);
    expect(listVersions(db, me, id)[0].replacedBy).toBe('ann');

    const bob = addUser(db, 'bob');
    const trashId = deleteEntry(db, me, id);
    setBoardMember(db, me, board, bob.id, 'editor');
    restoreFromTrash(db, me, trashId);
    expect(titles(bob, id)).toEqual([]);
    expect(titles(me, id)).toEqual(['Old']);
  });

  it('keeps images that only occur in earlier versions', () => {
    const name = '11111111-1111-4111-8111-111111111111.png';
    const foreign = '22222222-2222-4222-8222-222222222222.png';
    registerUpload(db, name, me.id);
    registerUpload(db, foreign, ann.id);
    const board = add(ROOT_BOARD_ID, 'Board', 'board');
    setBoardMember(db, me, board, ann.id, 'editor');
    const id = add(board, 'Card', 'card', `![](/api/uploads/${name}) ![](/api/uploads/${foreign})`);
    updateEntry(db, me, id, { description: 'No image' });
    expect(collectReferencedUploads(db)).toContain(name);
    expect(canReadUpload(db, ann, name)).toBe(true);
    // Neither a mention in a version nor the change by somebody who can see it unlocks a file
    updateEntry(db, ann, id, { description: 'Still none' });
    expect(canReadUpload(db, me, foreign)).toBe(false);

    const trashId = deleteEntry(db, me, id);
    expect(canReadUpload(db, ann, name)).toBe(false);
    restoreFromTrash(db, me, trashId);
    expect(canReadUpload(db, ann, name)).toBe(true);

    deleteVersions(db, me, id);
    expect(listVersions(db, me, id)).toEqual([]);
    expect(collectReferencedUploads(db)).not.toContain(name);
    expect(canReadUpload(db, ann, name)).toBe(false);
  });

  it('is replaced by an import', () => {
    const file = JSON.parse(JSON.stringify(exportWorkspace(db, me)));
    updateEntry(db, me, ROOT_BOARD_ID, { title: 'Renamed' });
    expect(listVersions(db, me, ROOT_BOARD_ID)).toHaveLength(1);
    importWorkspace(db, me, file);
    expect(listVersions(db, me, ROOT_BOARD_ID)).toEqual([]);
  });
});

describe('diffLines', () => {
  const show = (a: string, b: string) =>
    diffLines(a, b).map(
      (l) => `${{ same: ' ', old: '-', new: '+', skipped: '…' }[l.kind]}${l.text}`,
    );

  it('finds changed lines', () => {
    expect(show('a\nb\nc', 'a\nx\nc\nd')).toEqual([' a', '-b', '+x', ' c', '+d']);
    expect(show('', 'a')).toEqual(['-', '+a']);
  });

  it('shortens unchanged parts', () => {
    const lines = Array.from({ length: 20 }, (_, i) => String(i));
    expect(show(lines.join('\n'), lines.with(10, 'x').join('\n'))).toEqual([
      '…8 unchanged lines',
      ' 8',
      ' 9',
      '-10',
      '+x',
      ' 11',
      ' 12',
      '…7 unchanged lines',
    ]);
  });

  it('copes with very long texts', () => {
    const long = (word: string) => Array.from({ length: 5000 }, (_, i) => word + i).join('\n');
    expect(diffLines(long('a'), long('b'))).toHaveLength(10_000);
  });
});
