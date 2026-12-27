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
import { removeBoardMember, setBoardMember } from '../src/lib/server/members.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { deleteUser } from '../src/lib/server/users.js';
import { listVoters, setVote } from '../src/lib/server/votes.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let viewer: Actor;
let editor: Actor;
let boardId: string;
let cardId: string;

const firstColumn = (id: string) => getBoardDetail(db, me, id).columns[0].id;
const voters = (id = cardId) => listVoters(db, me, id).map((p) => p.username);

beforeEach(() => {
  ({ db, me } = openTestDb());
  viewer = addUser(db, 'viewer');
  editor = addUser(db, 'editor');
  boardId = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'board', title: 'B' }).id;
  cardId = createEntry(db, me, firstColumn(boardId), { type: 'card', title: 'C' }).id;
  setBoardMember(db, me, boardId, viewer.id, 'viewer');
  setBoardMember(db, me, boardId, editor.id, 'editor');
});

describe('votes', () => {
  it('count once for each person, without changing the entry', () => {
    const before = getEntry(db, me, cardId);
    setVote(db, viewer, cardId, true);
    setVote(db, viewer, cardId, true);
    setVote(db, me, cardId, true);
    expect(voters()).toHaveLength(2);
    expect(getEntry(db, viewer, cardId)).toMatchObject({ voteCount: 2, hasVoted: true });
    expect(getEntry(db, editor, cardId)).toMatchObject({ voteCount: 2, hasVoted: false });
    setVote(db, me, cardId, false);
    setVote(db, me, cardId, false);
    expect(voters()).toEqual(['viewer']);
    expect(getEntry(db, me, cardId)).toEqual({ ...before, voteCount: 1 });
  });

  it('are for cards and links on shared boards', () => {
    expect(() => setVote(db, viewer, boardId, true)).toThrow('Only cards and links');
    const own = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'card', title: 'P' }).id;
    expect(() => setVote(db, me, own, true)).toThrow('shared boards');
    expect(() => setVote(db, viewer, own, true)).toThrow('not found');
  });

  it('go when somebody loses access or their account', () => {
    for (const person of [me, viewer, editor]) setVote(db, person, cardId, true);
    removeBoardMember(db, me, boardId, viewer.id);
    expect(voters()).not.toContain('viewer');
    expect(voters()).toHaveLength(2);
    deleteUser(db, editor.id);
    expect(voters()).toHaveLength(1);
  });

  it('go when the entry moves to where somebody cannot see it', () => {
    for (const person of [me, viewer]) setVote(db, person, cardId, true);
    updateEntry(db, me, cardId, { columnId: firstColumn(ROOT_BOARD_ID) });
    expect(voters()).not.toContain('viewer');
  });

  it('survive the trash, but only of people who still have access', () => {
    setVote(db, viewer, cardId, true);
    setVote(db, editor, cardId, true);
    const trashId = deleteEntry(db, me, cardId);
    removeBoardMember(db, me, boardId, viewer.id);
    restoreFromTrash(db, me, trashId);
    expect(voters()).toEqual(['editor']);
  });

  it('are not part of a copy', () => {
    setVote(db, viewer, cardId, true);
    expect(duplicateEntry(db, me, cardId).voteCount).toBe(0);
  });
});
