import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { canAccess, ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  convertContainer,
  createEntry,
  deleteEntry,
  getBoardDetail,
  getBoardTree,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import { deleteColumn, updateColumn } from '../src/lib/server/columns.js';
import { listFavorites } from '../src/lib/server/favorites.js';
import { searchEntries } from '../src/lib/server/search.js';
import { importWorkspace, exportWorkspace } from '../src/lib/server/export.js';
import { createLabel, listLabels } from '../src/lib/server/labels.js';
import {
  countSharedBoards,
  getBoardMembers,
  listPeople,
  removeBoardMember,
  setBoardMember,
} from '../src/lib/server/members.js';
import { emptyTrash, listTrash, restoreFromTrash } from '../src/lib/server/trash.js';
import { canReadUpload, registerUpload } from '../src/lib/server/upload-access.js';
import { deleteUser, listUsers, updateUser } from '../src/lib/server/users.js';
import { collectMoveBoardOptions } from '../src/lib/dnd.js';
import { updateEntrySchema } from '../src/lib/server/schemas.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
let other: Actor;
/** Home > Outer > Shared > Inner, with a card in each board. */
let outer: string;
let shared: string;
let inner: string;

const column = (actor: Actor, boardId: string, index = 0) =>
  getBoardDetail(db, actor, boardId).columns[index].id;
const board = (actor: Actor, parent: string, title: string) =>
  createEntry(db, actor, column(actor, parent), { type: 'board', title }).id;
const card = (actor: Actor, parent: string, title: string, description = '') =>
  createEntry(db, actor, column(actor, parent), { type: 'card', title, description }).id;
const titles = (actor: Actor, boardId: string) =>
  getBoardDetail(db, actor, boardId).columns.flatMap((c) => c.entries.map((e) => e.title));
const share = (boardId: string, actor: Actor, role: 'viewer' | 'editor') =>
  setBoardMember(db, me, boardId, actor.id, role);

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  other = addUser(db, 'other');
  outer = board(me, ROOT_BOARD_ID, 'Outer');
  shared = board(me, outer, 'Shared');
  inner = board(me, shared, 'Inner');
  for (const [id, name] of [
    [outer, 'Outer'],
    [shared, 'Shared'],
    [inner, 'Inner'],
  ]) {
    card(me, id, `Card in ${name}`);
  }
});

describe('sharing', () => {
  it('covers everything inside the board and hides everything around it', () => {
    share(shared, guest, 'viewer');
    const detail = getBoardDetail(db, guest, inner);
    expect(detail).toMatchObject({ access: 'viewer', canManage: false, owner: { id: me.id } });
    expect(detail.breadcrumbs.map((b) => b.title)).toEqual(['Shared', 'To Do', 'Inner']);
    expect(() => getBoardDetail(db, guest, outer)).toThrow(/not found/);
    expect(
      searchEntries(db, guest, 'card')
        .map((r) => r.location)
        .toSorted(),
    ).toEqual(['Shared › To Do', 'Shared › To Do › Inner › To Do']);

    const [home, root, ...rest] = getBoardTree(db, guest);
    expect(home).toMatchObject({ id: 'root', access: 'owner', owner: null });
    expect(rest).toEqual([]);
    expect(root).toMatchObject({ id: shared, access: 'viewer', canManage: false, isShared: true });
    expect(root).toMatchObject({ parentBoardId: null, parentColumnId: null });
    expect(root.columns[0].boards).toMatchObject([{ id: inner, access: 'viewer' }]);
    expect(getBoardTree(db, me)).toHaveLength(1);
  });

  it('can raise access further down, but not reduce it', () => {
    share(shared, guest, 'viewer');
    expect(() => share(inner, guest, 'viewer')).toThrow(/already has this access through “Shared”/);
    share(inner, guest, 'editor');
    expect(() => card(guest, shared, 'x')).toThrow(/only view/);
    card(guest, inner, 'By guest');
    // One tree, because the inner board is visible in the shared one
    const tree = getBoardTree(db, guest);
    expect(tree).toHaveLength(2);
    expect(tree[1].columns[0].boards[0]).toMatchObject({ access: 'editor', canManage: false });
    expect(getBoardMembers(db, me, inner).members).toMatchObject([
      { role: 'editor', inherited: false },
      { role: 'viewer', inherited: true, via: 'Shared' },
    ]);

    // The extra access stays when the outer one ends, and is still listed
    removeBoardMember(db, me, shared, guest.id);
    expect(titles(guest, inner)).toContain('By guest');
    expect(getBoardMembers(db, me, inner).members).toHaveLength(1);
    removeBoardMember(db, me, inner, guest.id);
    expect(getBoardTree(db, guest)).toHaveLength(1);
  });

  it('does not tell members the names of boards they cannot see', () => {
    share(outer, other, 'editor');
    share(shared, guest, 'viewer');
    const { owner, members } = getBoardMembers(db, guest, shared);
    expect(owner.username).toBe('me');
    expect(members.find((m) => m.person.id === other.id)).toMatchObject({
      inherited: true,
      via: null,
    });
    expect(JSON.stringify(members)).not.toContain('Outer');
  });

  it('is up to the owner, except for leaving', () => {
    share(shared, guest, 'editor');
    expect(() => setBoardMember(db, guest, shared, other.id, 'viewer')).toThrow(/Only the owner/);
    expect(() => setBoardMember(db, guest, inner, guest.id, 'editor')).toThrow(/Only the owner/);
    share(shared, other, 'viewer');
    expect(() => removeBoardMember(db, guest, shared, other.id)).toThrow(/Only the owner/);
    expect(() => removeBoardMember(db, guest, inner, guest.id)).toThrow(/not given on this board/);
    removeBoardMember(db, guest, shared, guest.id);
    expect(canAccess(db, guest, shared, 'viewer')).toBe(false);
  });

  it('refuses Home, cards, the owner, and accounts that are not active', () => {
    updateUser(db, other.id, { disabled: true });
    expect(listPeople(db, me).map((p) => p.username)).toEqual(['guest']);
    expect(() => share(shared, other, 'viewer')).toThrow(/Account not found/);
    expect(() => share(ROOT_BOARD_ID, guest, 'viewer')).toThrow(/Home cannot be shared/);
    expect(() => share(me.rootBoardId, guest, 'viewer')).toThrow(/Home cannot be shared/);
    expect(() => share(card(me, shared, 'x'), guest, 'viewer')).toThrow(/Board not found/);
    expect(() => share(shared, me, 'viewer')).toThrow(/already belongs to you/);
    expect(() => setBoardMember(db, me, shared, Number.NaN, 'viewer')).toThrow(/not found/);
  });

  it('keeps favorites personal and lets viewers have them', () => {
    share(shared, guest, 'viewer');
    updateEntry(db, guest, inner, { isFavorite: true });
    updateColumn(db, guest, column(me, shared), { isFavorite: true });
    expect(listFavorites(db, guest).map((f) => f.title)).toEqual(['Inner', 'To Do']);
    expect(listFavorites(db, me)).toEqual([]);
    expect(() => updateEntry(db, guest, inner, { isFavorite: true, title: 'x' })).toThrow(/only/);
    removeBoardMember(db, me, shared, guest.id);
    expect(listFavorites(db, guest)).toEqual([]);
  });

  it("offers members only those of the owner's labels that they can see in use", () => {
    const used = createLabel(db, me, { name: 'Used', color: 'red' });
    createLabel(db, me, { name: 'Private', color: 'blue' });
    updateEntry(db, me, inner, { labelIds: [used.id] });
    share(shared, guest, 'editor');
    expect(getBoardDetail(db, guest, shared).labels?.map((l) => l.name)).toEqual(['Used']);
    expect(getBoardDetail(db, me, shared).labels).toBeNull();
    const id = card(guest, shared, 'Labelled');
    expect(updateEntry(db, guest, id, { labelIds: [used.id] }).labelIds).toEqual([used.id]);
    const own = createLabel(db, guest, { name: 'Mine', color: 'red' });
    expect(() => updateEntry(db, guest, id, { labelIds: [own.id] })).toThrow(/Label not found/);
  });

  it('does not list archived boards, as in the sidebar of the owner', () => {
    share(shared, guest, 'editor');
    updateEntry(db, me, outer, { archived: true });
    expect(getBoardTree(db, guest)).toHaveLength(1);
    expect(titles(guest, shared)).toContain('Card in Shared');
  });
});

describe('editing shared boards', () => {
  beforeEach(() => share(shared, guest, 'editor'));

  it('includes everything inside, but not the place of the board itself', () => {
    const target = column(me, shared, 1);
    updateEntry(db, guest, inner, { columnId: target, title: 'Renamed' });
    updateEntry(db, guest, shared, { title: 'Still fine' });
    convertContainer(db, guest, inner, { targetType: 'collection' });
    for (const change of [{ archived: true }, { position: 0 }, { columnId: target }]) {
      expect(() => updateEntry(db, guest, shared, change)).toThrow(/Only its owner/);
    }
    expect(() => deleteEntry(db, guest, shared)).toThrow(/Only its owner/);
    expect(titles(me, outer)).toContain('Still fine');
  });

  it('puts deleted items in the trash of the owner, where the editor can only undo it', () => {
    share(inner, other, 'viewer');
    const trashId = deleteEntry(db, guest, inner);
    expect(canAccess(db, other, inner, 'viewer')).toBe(false);
    expect(listTrash(db, guest)).toEqual([]);
    expect(listTrash(db, me)).toMatchObject([
      {
        title: 'Inner',
        deletedBy: 'guest',
        location: 'Home › To Do › Outer › To Do › Shared › To Do',
      },
    ]);
    emptyTrash(db, guest);
    expect(() => restoreFromTrash(db, other, trashId)).toThrow(/no longer in the trash/);

    expect(restoreFromTrash(db, guest, trashId)).toMatchObject({ boardId: shared });
    expect(titles(me, shared)).toContain('Inner');
    // Shares come back too
    expect(titles(other, inner)).toEqual(['Card in Inner']);
  });

  it('does not let former editors bring items back', () => {
    const cardId = card(me, shared, 'Gone');
    const trashId = deleteEntry(db, guest, cardId);
    share(shared, guest, 'viewer');
    expect(() => restoreFromTrash(db, guest, trashId)).toThrow(/Only the owner/);
    removeBoardMember(db, me, shared, guest.id);
    expect(() => restoreFromTrash(db, guest, trashId)).toThrow(/Only the owner/);
    expect(titles(guest, ROOT_BOARD_ID)).toEqual([]);
    restoreFromTrash(db, me, trashId);
    expect(titles(me, shared)).toContain('Gone');
  });

  it('restores to the Home of the owner only when the owner does it', () => {
    const trashId = deleteColumn(db, guest, column(me, inner));
    deleteEntry(db, me, inner);
    expect(() => restoreFromTrash(db, guest, trashId)).toThrow(/Only the owner/);
    expect(restoreFromTrash(db, me, trashId)).toMatchObject({ boardId: 'root' });
  });

  it('shares images both ways, as long as the board is shared', () => {
    const mine = '11111111-1111-1111-1111-111111111111.png';
    const theirs = '22222222-2222-2222-2222-222222222222.png';
    registerUpload(db, mine, me.id);
    registerUpload(db, theirs, guest.id);
    card(me, inner, 'A', `![](/api/uploads/${mine})`);
    card(guest, inner, 'B', `![](/api/uploads/${theirs})`);
    expect([canReadUpload(db, guest, mine), canReadUpload(db, me, theirs)]).toEqual([true, true]);
    expect(canReadUpload(db, other, mine)).toBe(false);
    removeBoardMember(db, me, shared, guest.id);
    expect([canReadUpload(db, guest, mine), canReadUpload(db, me, theirs)]).toEqual([false, true]);
  });
});

describe('moving to another owner', () => {
  let target: string;
  beforeEach(() => {
    target = board(guest, ROOT_BOARD_ID, 'Of guest');
    setBoardMember(db, guest, target, me.id, 'editor');
  });

  it('asks first, then adapts labels, shares, and access', () => {
    share(shared, other, 'viewer');
    const urgent = createLabel(db, me, { name: 'Urgent', color: 'red' });
    const secret = createLabel(db, me, { name: 'Secret', color: 'red' });
    const theirs = createLabel(db, guest, { name: 'urgent', color: 'blue' });
    updateEntry(db, me, inner, { labelIds: [urgent.id, secret.id] });

    const move = { targetBoardId: target };
    const question = (id: string) => {
      try {
        updateEntry(db, me, id, move);
      } catch (err) {
        return err as { status: number; message: string };
      }
    };
    expect(question(shared)).toMatchObject({ status: 428 });
    expect(question(shared)?.message).toMatch(/belongs to guest.+“Shared”.+lose the access/);
    expect(question(card(me, shared, 'x'))?.message).not.toMatch(/lose the access/);
    expect(titles(me, outer)).toContain('Shared');

    updateEntry(db, me, shared, { ...move, transferOwnership: true });
    expect(getBoardDetail(db, guest, shared).access).toBe('owner');
    expect(getBoardDetail(db, me, shared)).toMatchObject({ access: 'editor', canManage: true });
    expect(canAccess(db, other, shared, 'viewer')).toBe(false);
    expect(getEntry(db, guest, inner).labelIds).toEqual([theirs.id]);

    // The former owner can edit it now, but not take it back
    const home = { columnId: column(me, ROOT_BOARD_ID), transferOwnership: true };
    expect(() => updateEntry(db, me, shared, home)).toThrow(/Only the owner can move items out/);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('needs edit access to the new place', () => {
    const move = { targetBoardId: target, transferOwnership: true };
    setBoardMember(db, guest, target, me.id, 'viewer');
    expect(() => updateEntry(db, me, shared, move)).toThrow(/only view/);
    removeBoardMember(db, guest, target, me.id);
    expect(() => updateEntry(db, me, shared, move)).toThrow(/Target board not found/);
  });

  it('keeps items from the trash of the former owner out of the moved board', () => {
    const trashId = deleteEntry(db, me, card(me, shared, 'Old'));
    updateEntry(db, me, shared, { targetBoardId: target, transferOwnership: true });
    expect(restoreFromTrash(db, me, trashId)).toMatchObject({ boardId: 'root' });
    expect(titles(guest, shared)).not.toContain('Old');
  });

  it('is not an update by itself', () => {
    expect(updateEntrySchema.safeParse({ transferOwnership: true }).success).toBe(false);
  });

  it('offers only places that the server accepts', () => {
    const own = collectMoveBoardOptions(getBoardTree(db, me), [shared]);
    expect(own.map((o) => o.label)).toEqual(['Home', 'Home / Outer', 'Of guest (shared by guest)']);
    const theirs = collectMoveBoardOptions(getBoardTree(db, me), [], guest.id);
    expect(theirs.map((o) => o.id)).toEqual([target]);
    setBoardMember(db, guest, target, me.id, 'viewer');
    expect(collectMoveBoardOptions(getBoardTree(db, me)).map((o) => o.id)).not.toContain(target);
  });
});

describe('accounts and imports with shared boards', () => {
  it('counts shared boards and removes them with the account of their owner', () => {
    const theirs = board(guest, ROOT_BOARD_ID, 'Of guest');
    setBoardMember(db, guest, theirs, me.id, 'editor');
    setBoardMember(db, guest, theirs, other.id, 'viewer');
    card(me, theirs, 'By me');
    share(shared, guest, 'editor');
    const kept = card(guest, shared, 'By guest');
    const trashId = deleteEntry(db, guest, card(me, shared, 'Deleted'));
    expect(listUsers(db).map((u) => [u.username, u.sharedBoards])).toEqual([
      ['guest', 1],
      ['me', 1],
      ['other', 0],
    ]);

    deleteUser(db, guest.id);
    expect(getBoardTree(db, me)).toHaveLength(1);
    expect(countSharedBoards(db, me)).toBe(0);
    expect(getEntry(db, me, kept).title).toBe('By guest');
    expect(listTrash(db, me)).toMatchObject([{ id: trashId, deletedBy: null }]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('ends shares when an import replaces the boards', () => {
    share(shared, guest, 'viewer');
    importWorkspace(db, me, exportWorkspace(db, me));
    expect(countSharedBoards(db, me)).toBe(0);
    expect(getBoardTree(db, guest)).toHaveLength(1);
  });

  it('replaces imported IDs that would lead to other API paths', () => {
    // Clicking "Delete" on such a card would call DELETE /api/admin/users/1 for whoever clicks.
    const evil = '../admin/users/1';
    const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    const at = '2026-01-01 00:00:00';
    const dates = { created_at: at, updated_at: at };
    const kept = '77777777-7777-4777-8777-777777777777';
    const home = { id: ROOT_BOARD_ID, column_id: null, type: 'board', title: 'Home', position: 0 };
    importWorkspace(db, guest, {
      version: 1,
      entries: [
        { ...home, ...dates },
        { id: kept, column_id: '../trash', type: 'board', title: 'Bait', position: 0, ...dates },
        { id: evil, column_id: evil, type: 'card', title: 'Delete me', position: 0, ...dates },
      ],
      columns: [
        { id: '../trash', board_id: ROOT_BOARD_ID, title: 'A', position: 0, ...dates },
        { id: evil, board_id: kept, title: 'B', position: 0, ...dates },
      ],
      labels: [{ id: evil, name: 'L', color: 'teal', created_at: at }],
      entry_labels: [{ entry_id: evil, label_id: evil }],
      templates: [{ id: evil, name: 'T', columns_json: '["To do"]', ...dates }],
      comments: [{ entry_id: evil, is_own: 1, author: '', body: 'Hi', ...dates }],
    });
    setBoardMember(db, guest, kept, me.id, 'editor');

    const [col] = getBoardDetail(db, me, kept).columns;
    expect(col).toMatchObject({ title: 'B', entries: [{ title: 'Delete me' }] });
    expect(col.id).toMatch(uuid);
    expect(col.entries[0].id).toMatch(uuid);
    expect(col.entries[0].labelIds).toEqual([listLabels(db, guest)[0].id]);
    for (const table of ['entries', 'columns', 'labels', 'templates', 'comments']) {
      const rows = db.prepare(`SELECT id FROM ${table}`).all() as Array<{ id: string }>;
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.id).toMatch(uuid);
    }
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
