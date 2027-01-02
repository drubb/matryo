import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  createEntry,
  deleteEntry,
  duplicateEntry,
  getBoardDetail,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import { migrateAndSeed } from '../src/lib/server/db.js';
import { removeBoardMember, setBoardMember } from '../src/lib/server/members.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { deleteUser } from '../src/lib/server/users.js';
import { listVoters, removeAllVotes, setVotes, updateVoting } from '../src/lib/server/votes.js';
import { addUser, openTestDb, UNDO_V22 } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let viewer: Actor;
let editor: Actor;
let boardId: string;
let cardId: string;

const firstColumn = (id: string) => getBoardDetail(db, me, id).columns[0].id;
const ON = { enabled: true, limit: null, stackable: false };
const voters = (id = cardId) => listVoters(db, me, id).voters.map((p) => p.username);

beforeEach(() => {
  ({ db, me } = openTestDb());
  viewer = addUser(db, 'viewer');
  editor = addUser(db, 'editor');
  boardId = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'board', title: 'B' }).id;
  cardId = createEntry(db, me, firstColumn(boardId), { type: 'card', title: 'C' }).id;
  setBoardMember(db, me, boardId, viewer.id, 'viewer');
  setBoardMember(db, me, boardId, editor.id, 'editor');
  updateVoting(db, me, boardId, ON);
});

describe('votes', () => {
  it('count once for each person, without changing the entry', () => {
    const before = getEntry(db, me, cardId);
    setVotes(db, viewer, cardId, 1);
    setVotes(db, viewer, cardId, 1);
    setVotes(db, me, cardId, 1);
    expect(voters()).toHaveLength(2);
    expect(getEntry(db, viewer, cardId)).toMatchObject({ voteCount: 2, myVotes: 1 });
    expect(getEntry(db, editor, cardId)).toMatchObject({ voteCount: 2, myVotes: 0 });
    setVotes(db, me, cardId, 0);
    setVotes(db, me, cardId, 0);
    expect(voters()).toEqual(['viewer']);
    expect(getEntry(db, me, cardId)).toEqual({ ...before, voteCount: 1 });
  });

  it('are for cards and links on boards where voting is turned on', () => {
    expect(() => setVotes(db, viewer, boardId, 1)).toThrow('Only cards and links');
    const own = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'card', title: 'P' }).id;
    expect(() => setVotes(db, me, own, 1)).toThrow('turned off');
    updateVoting(db, me, ROOT_BOARD_ID, ON);
    setVotes(db, me, own, 1);
    expect(voters(own)).toEqual(['me']);
    expect(() => setVotes(db, viewer, own, 1)).toThrow('not found');
  });

  it('go when somebody loses access or their account', () => {
    for (const person of [me, viewer, editor]) setVotes(db, person, cardId, 1);
    removeBoardMember(db, me, boardId, viewer.id);
    expect(voters()).not.toContain('viewer');
    expect(voters()).toHaveLength(2);
    deleteUser(db, editor.id);
    expect(voters()).toHaveLength(1);
  });

  it('go when the entry moves to where somebody cannot see it', () => {
    for (const person of [me, viewer]) setVotes(db, person, cardId, 1);
    updateEntry(db, me, cardId, { columnId: firstColumn(ROOT_BOARD_ID) });
    expect(voters()).not.toContain('viewer');
  });

  it('survive the trash, but only of people who still have access', () => {
    setVotes(db, viewer, cardId, 1);
    setVotes(db, editor, cardId, 1);
    const trashId = deleteEntry(db, me, cardId);
    removeBoardMember(db, me, boardId, viewer.id);
    restoreFromTrash(db, me, trashId);
    expect(voters()).toEqual(['editor']);
  });

  it('are not part of a copy', () => {
    setVotes(db, viewer, cardId, 1);
    expect(duplicateEntry(db, me, cardId).voteCount).toBe(0);
  });
});

describe('rules for votes', () => {
  const addCard = (column = firstColumn(boardId)) =>
    createEntry(db, me, column, { type: 'card', title: 'More' }).id;
  const votesOf = (actor: Actor, id: string) => getEntry(db, actor, id).myVotes;

  it('are off on new boards, and only editors can change them', () => {
    const board = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'board', title: 'N' });
    expect(getBoardDetail(db, me, board.id).voting).toEqual({ ...ON, enabled: false });
    expect(() => updateVoting(db, viewer, boardId, ON)).toThrow();
    expect(() => removeAllVotes(db, viewer, boardId)).toThrow();
    expect(() => updateVoting(db, me, cardId, ON)).toThrow('Board not found');
    updateVoting(db, editor, boardId, { enabled: true, limit: 5, stackable: true });
    expect(getBoardDetail(db, viewer, boardId).voting).toEqual({
      enabled: true,
      limit: 5,
      stackable: true,
    });
  });

  it('limit the votes of each person on the board', () => {
    updateVoting(db, me, boardId, { ...ON, limit: 2 });
    const [second, third] = [addCard(), addCard()];
    expect(() => setVotes(db, me, cardId, 2)).toThrow('only get one vote');
    setVotes(db, me, cardId, 1);
    setVotes(db, me, second, 1);
    expect(() => setVotes(db, me, third, 1)).toThrow('You can use 2 votes');
    setVotes(db, viewer, third, 1);
    setVotes(db, me, second, 0);
    setVotes(db, me, third, 1);
    expect(getEntry(db, me, third).voteCount).toBe(2);
  });

  it('can allow several votes for one entry', () => {
    updateVoting(db, me, boardId, { enabled: true, limit: 5, stackable: true });
    const others = [addCard(), addCard(), addCard()];
    setVotes(db, me, cardId, 2);
    for (const id of others) setVotes(db, me, id, 1);
    expect(() => setVotes(db, me, cardId, 3)).toThrow('You can use 5 votes');
    setVotes(db, viewer, cardId, 5);
    expect(getEntry(db, me, cardId)).toMatchObject({ voteCount: 7, myVotes: 2 });
    expect(listVoters(db, me, cardId).voters.map((v) => [v.username, v.count])).toEqual([
      ['me', 2],
      ['viewer', 5],
    ]);
  });

  it('do not count boards inside, or archived and deleted entries', () => {
    updateVoting(db, me, boardId, { ...ON, limit: 1 });
    const inner = createEntry(db, me, firstColumn(boardId), { type: 'board', title: 'I' }).id;
    updateVoting(db, me, inner, { ...ON, limit: 1 });
    setVotes(db, me, addCard(firstColumn(inner)), 1);
    setVotes(db, me, cardId, 1);
    updateEntry(db, me, cardId, { archived: true });
    expect(() => setVotes(db, viewer, cardId, 1)).toThrow('Archived');
    const second = addCard();
    setVotes(db, me, second, 1);
    deleteEntry(db, me, second);
    setVotes(db, me, addCard(), 1);
    // Restored votes stay, even if there are too many of them now
    updateEntry(db, me, cardId, { archived: false });
    expect(votesOf(me, cardId)).toBe(1);
    expect(() => setVotes(db, me, addCard(), 1)).toThrow('You can use 1 vote ');
  });

  it('keep existing votes when they become stricter, which can still be taken back', () => {
    updateVoting(db, me, boardId, { enabled: true, limit: 5, stackable: true });
    setVotes(db, me, cardId, 4);
    updateVoting(db, me, boardId, { ...ON, limit: 2 });
    expect(votesOf(me, cardId)).toBe(4);
    setVotes(db, me, cardId, 3);
    expect(() => setVotes(db, me, cardId, 4)).toThrow('only get one vote');
    updateVoting(db, me, boardId, { ...ON, enabled: false });
    expect(getEntry(db, me, cardId).voteCount).toBe(3);
    setVotes(db, me, cardId, 0);
    expect(voters()).toEqual([]);
  });

  it('allow a new round without the votes of everyone', () => {
    setVotes(db, me, cardId, 1);
    setVotes(db, viewer, cardId, 1);
    const inner = createEntry(db, me, firstColumn(boardId), { type: 'board', title: 'I' }).id;
    updateVoting(db, me, inner, ON);
    const kept = addCard(firstColumn(inner));
    setVotes(db, me, kept, 1);
    updateEntry(db, me, cardId, { archived: true });
    removeAllVotes(db, editor, boardId);
    expect(voters()).toEqual([]);
    expect(voters(kept)).toEqual(['me']);
  });

  it('are part of copies, the trash, and exports, together with the own votes', () => {
    const rules = { enabled: true, limit: 5, stackable: true };
    updateVoting(db, me, boardId, rules);
    setVotes(db, me, cardId, 3);
    setVotes(db, viewer, cardId, 2);
    const copy = getBoardDetail(db, me, duplicateEntry(db, me, boardId).id);
    expect(copy.voting).toEqual(rules);
    expect(copy.columns[0].entries[0].voteCount).toBe(0);

    restoreFromTrash(db, me, deleteEntry(db, me, boardId));
    expect(getBoardDetail(db, me, boardId).voting).toEqual(rules);
    expect(getEntry(db, me, cardId)).toMatchObject({ voteCount: 5, myVotes: 3 });

    updateVoting(db, me, ROOT_BOARD_ID, ON);
    const other = addUser(db, 'other');
    importWorkspace(db, other, JSON.parse(JSON.stringify(exportWorkspace(db, me))));
    const home = getBoardDetail(db, other, ROOT_BOARD_ID);
    expect(home.voting).toEqual(ON);
    const imported = home.columns[0].entries.find((e) => e.title === 'B')!;
    const detail = getBoardDetail(db, other, imported.id);
    expect(detail.voting).toEqual(rules);
    // Votes of other people are not in the file
    expect(detail.columns[0].entries[0]).toMatchObject({ voteCount: 3, myVotes: 3 });
  });

  it('are turned on for boards that were shared before there were rules', () => {
    const inner = createEntry(db, me, firstColumn(boardId), { type: 'board', title: 'I' }).id;
    setVotes(db, viewer, cardId, 1);
    db.exec(`
      ${UNDO_V22}
      ALTER TABLE entry_votes DROP COLUMN count;
      ALTER TABLE entries DROP COLUMN votes_on;
      ALTER TABLE entries DROP COLUMN vote_limit;
      ALTER TABLE entries DROP COLUMN votes_stack;
      DROP TABLE public_links; DROP TABLE visitor_votes;
      ALTER TABLE users DROP COLUMN is_first_admin;
      PRAGMA user_version = 15;`);
    migrateAndSeed(db);
    const isOn = (id: string) => getBoardDetail(db, me, id).voting.enabled;
    expect([boardId, inner, ROOT_BOARD_ID].map(isOn)).toEqual([true, true, false]);
    expect(getEntry(db, viewer, cardId)).toMatchObject({ voteCount: 1, myVotes: 1 });
  });
});
