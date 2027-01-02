import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { listActivity, purgeOldActivity } from '../src/lib/server/activity.js';
import { createSession, getSessionUser } from '../src/lib/server/auth.js';
import {
  createEntry,
  deleteEntry,
  getBoardDetail,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import { createColumn, updateColumn } from '../src/lib/server/columns.js';
import {
  addComment,
  deleteComment,
  listComments,
  updateComment,
} from '../src/lib/server/comments.js';
import {
  liveVersion,
  openEventStream,
  subscribe,
  withEventSource,
} from '../src/lib/server/events.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { removeBoardMember, setBoardMember } from '../src/lib/server/members.js';
import { listTrash, restoreFromTrash } from '../src/lib/server/trash.js';
import { deleteUser, updateUser } from '../src/lib/server/users.js';
import { describeActivity } from '../src/lib/activity-text.js';
import { formatTime } from '../src/lib/time.js';
import type { LiveEvent } from '../src/lib/types.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
let other: Actor;
/** Home > Outer > Shared > Inner, with a card on the shared and one on the inner board. */
let outer: string;
let shared: string;
let inner: string;
let card: string;
let innerCard: string;

const column = (actor: Actor, boardId: string, index = 0) =>
  getBoardDetail(db, actor, boardId).columns[index].id;
const add = (actor: Actor, parent: string, title: string, type: 'card' | 'board' = 'card') =>
  createEntry(db, actor, column(actor, parent), { type, title }).id;
const share = (boardId: string, actor: Actor, role: 'viewer' | 'editor' = 'editor') =>
  setBoardMember(db, me, boardId, actor.id, role);
const assignees = (entryId: string) => getEntry(db, me, entryId).assignees.map((p) => p.username);
const activity = (actor: Actor, boardId: string) => listActivity(db, actor, boardId).items;
const sentences = (actor: Actor, boardId: string) =>
  activity(actor, boardId).map((item) => {
    const { before, after } = describeActivity(item);
    return `${item.person} ${before} “${item.title}” ${after}`.trim();
  });

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  other = addUser(db, 'other');
  outer = add(me, ROOT_BOARD_ID, 'Outer', 'board');
  shared = add(me, outer, 'Shared', 'board');
  inner = add(me, shared, 'Inner', 'board');
  card = add(me, shared, 'Card');
  innerCard = add(me, inner, 'Inner card');
});

describe('live updates', () => {
  /** Listens like an open page. `take` returns what arrived since the last call. */
  function listen(actor: Actor, client: string | null = null) {
    const session = createSession(db, actor.id);
    const sessionHash = getSessionUser(db, session)!.tokenHash;
    let events: LiveEvent[] = [];
    const close = vi.fn(() => stop());
    const stop = subscribe({ db, actor, sessionHash, client, send: (e) => events.push(e), close });
    return {
      sessionHash,
      close,
      take: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        const taken = events;
        events = [];
        return taken;
      },
    };
  }

  it('tell everyone who can see a board, and nobody else', async () => {
    share(shared, guest, 'viewer');
    const [mine, guests, others] = [listen(me), listen(guest), listen(other)];
    await mine.take();
    await guests.take();

    updateEntry(db, me, innerCard, { title: 'Changed' });
    expect(await mine.take()).toEqual([
      { boards: [inner, shared], sidebar: false, lostAccess: false, details: [], inbox: false },
    ]);
    expect(await guests.take()).toEqual([
      { boards: [inner, shared], sidebar: false, lostAccess: false, details: [], inbox: false },
    ]);
    // The board around a shared one stays unknown
    updateEntry(db, me, shared, { title: 'Renamed' });
    expect((await guests.take())[0]).toMatchObject({ boards: [shared], sidebar: true });
    add(me, outer, 'Private');
    expect(await guests.take()).toEqual([]);
    expect(await others.take()).toEqual([]);
  });

  it('call the own Home by its alias, and leave out the tab a change comes from', async () => {
    const [tab, otherTab] = [listen(me, 'tab'), listen(me, 'other tab')];
    withEventSource('tab', () => add(me, ROOT_BOARD_ID, 'On Home'));
    expect(await tab.take()).toEqual([]);
    expect((await otherTab.take())[0].boards).toEqual([ROOT_BOARD_ID]);
  });

  it('check access again for each event', async () => {
    share(shared, guest);
    const guests = listen(guest);
    await guests.take();
    removeBoardMember(db, me, shared, guest.id);
    expect(await guests.take()).toEqual([
      { boards: [], sidebar: true, lostAccess: true, details: [], inbox: true },
    ]);
    updateEntry(db, me, card, { title: 'Later' });
    expect(await guests.take()).toEqual([]);
  });

  it('do not tell where something was moved', async () => {
    share(shared, guest);
    const guests = listen(guest);
    await guests.take();
    updateEntry(db, me, card, { targetBoardId: outer });
    expect((await guests.take()).flatMap((e) => e.boards)).toEqual([shared]);
    updateEntry(db, me, inner, { targetBoardId: outer });
    expect((await guests.take())[0]).toMatchObject({ boards: [shared], lostAccess: true });
  });

  it('reach people who can only see a board inside the changed one', async () => {
    share(inner, guest);
    const guests = listen(guest);
    await guests.take();
    const trashId = deleteEntry(db, me, shared);
    expect((await guests.take())[0]).toMatchObject({ boards: [], lostAccess: true });
    restoreFromTrash(db, me, trashId);
    expect((await guests.take())[0]).toMatchObject({ boards: [inner], sidebar: true });
  });

  it('reach people on a board that became done together with its column', async () => {
    share(inner, guest);
    const guests = listen(guest);
    await guests.take();
    updateColumn(db, me, column(me, shared), { marksDone: true, completeEntries: true });
    expect((await guests.take())[0]).toMatchObject({ boards: [inner] });
    expect(getBoardDetail(db, guest, inner).board.isDone).toBe(true);
  });

  it('end with the session and with the account', async () => {
    share(shared, guest);
    const [ended, active] = [listen(guest), listen(guest)];
    await ended.take();
    await active.take();
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(ended.sessionHash);
    updateEntry(db, me, card, { title: 'Later' });
    expect(await ended.take()).toEqual([]);
    expect(ended.close).toHaveBeenCalled();
    expect(await active.take()).toHaveLength(1);
    updateUser(db, guest.id, { disabled: true });
    expect(active.close).toHaveBeenCalled();
  });

  it('catch up after a lost connection', async () => {
    const { sessionHash } = listen(me);
    const read = async (since: string) => {
      const reader = openEventStream(db, me, { sessionHash, client: null, since }).getReader();
      let text = '';
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 20));
      for (;;) {
        const chunk = await Promise.race([reader.read(), timeout]);
        if (!chunk || chunk.done) break;
        text += new TextDecoder().decode(chunk.value);
      }
      await reader.cancel();
      return text;
    };
    await new Promise((resolve) => setImmediate(resolve));
    const version = liveVersion(me.id);
    expect(await read(version)).not.toContain('data:');
    add(me, ROOT_BOARD_ID, 'Missed');
    await new Promise((resolve) => setImmediate(resolve));
    expect(liveVersion(me.id)).not.toBe(version);
    expect(await read(version)).toContain('"lostAccess":true');
  });
});

describe('assignees', () => {
  it('are people with access to the board', () => {
    const assign = (ids: number[]) => updateEntry(db, me, card, { assigneeIds: ids });
    expect(() => assign([guest.id])).toThrow(/Only people with access/);
    expect(() => assign([999])).toThrow(/Only people with access/);
    share(outer, guest, 'viewer');
    expect(assign([guest.id, me.id]).assignees.map((p) => p.username)).toEqual(['guest', 'me']);
    expect(assign([me.id]).assignees.map((p) => p.username)).toEqual(['me']);
    expect(() => updateEntry(db, guest, card, { assigneeIds: [guest.id] })).toThrow(/only view/);
    expect(() => updateEntry(db, me, ROOT_BOARD_ID, { assigneeIds: [me.id] })).toThrow(/Home/);
    updateUser(db, guest.id, { disabled: true });
    expect(() => assign([guest.id])).toThrow(/Only people with access/);
  });

  it('count as a change of the entry', () => {
    const { revision } = getEntry(db, me, card);
    expect(updateEntry(db, me, card, { assigneeIds: [me.id] }).revision).toBe(revision + 1);
    expect(updateEntry(db, me, card, { assigneeIds: [me.id] }).revision).toBe(revision + 1);
  });

  it('end with the access, but only where it ends', () => {
    share(shared, guest);
    share(inner, other);
    for (const id of [card, inner, innerCard]) {
      updateEntry(db, me, id, { assigneeIds: id === card ? [guest.id] : [guest.id, other.id] });
    }
    removeBoardMember(db, me, shared, guest.id);
    expect([card, inner, innerCard].map(assignees)).toEqual([[], ['other'], ['other']]);
  });

  it('end when an entry moves out of their sight', () => {
    share(shared, guest);
    updateEntry(db, me, card, { assigneeIds: [guest.id, me.id] });
    updateEntry(db, me, card, { targetBoardId: inner });
    expect(assignees(card)).toEqual(['guest', 'me']);
    updateEntry(db, me, card, { targetBoardId: outer });
    expect(assignees(card)).toEqual(['me']);
  });

  it('come back from the trash if they still have access', () => {
    share(shared, guest);
    share(shared, other);
    updateEntry(db, me, card, { assigneeIds: [guest.id, other.id] });
    const trashId = deleteEntry(db, me, card);
    removeBoardMember(db, me, shared, other.id);
    restoreFromTrash(db, me, trashId);
    expect(assignees(card)).toEqual(['guest']);
  });
});

describe('comments', () => {
  it('are written by editors, and changed only by their authors', () => {
    share(shared, guest);
    share(shared, other, 'viewer');
    const mine = addComment(db, me, card, 'By me');
    const theirs = addComment(db, guest, card, 'By guest');
    expect(() => addComment(db, other, card, 'x')).toThrow(/only view/);
    expect(() => addComment(db, me, inner, 'x')).toThrow(/Only cards and links/);

    expect(listComments(db, guest, card)).toMatchObject([
      { body: 'By me', author: 'me', canEdit: false, canDelete: false },
      { body: 'By guest', author: 'guest', canEdit: true, canDelete: true, isEdited: false },
    ]);
    expect(listComments(db, other, card).some((c) => c.canEdit || c.canDelete)).toBe(false);
    expect(getEntry(db, other, card).commentCount).toBe(2);

    expect(updateComment(db, guest, card, theirs.id, 'New')).toMatchObject({ isEdited: true });
    expect(() => updateComment(db, guest, card, mine.id, 'x')).toThrow(/Only the author/);
    expect(() => updateComment(db, me, card, theirs.id, 'x')).toThrow(/Only the author/);
    expect(() => deleteComment(db, guest, card, mine.id)).toThrow(/Only the author or the owner/);
    deleteComment(db, me, card, theirs.id);
    expect(listComments(db, me, card).map((c) => c.body)).toEqual(['By me']);
    // The entry in the address has to be the one the comment belongs to
    expect(() => deleteComment(db, me, innerCard, mine.id)).toThrow(/Comment not found/);
  });

  it('can no longer be changed by authors who lost the right to edit', () => {
    share(shared, guest);
    const comment = addComment(db, guest, card, 'By guest');
    share(shared, guest, 'viewer');
    expect(listComments(db, guest, card)).toMatchObject([{ canEdit: false, canDelete: false }]);
    expect(() => updateComment(db, guest, card, comment.id, 'x')).toThrow(/only view/);
    expect(() => deleteComment(db, guest, card, comment.id)).toThrow(/only view/);
  });

  it('come back from the trash and stay when an account is deleted', () => {
    share(shared, guest);
    share(shared, other);
    addComment(db, guest, card, 'By guest');
    addComment(db, other, card, 'By other');
    deleteUser(db, other.id);
    const trashId = deleteEntry(db, me, shared);
    deleteUser(db, guest.id);
    restoreFromTrash(db, me, trashId);
    expect(listComments(db, me, card)).toMatchObject([
      { body: 'By guest', author: 'Deleted account' },
      { body: 'By other', author: 'Deleted account' },
    ]);
  });

  it('are exported with names, and imported without linking accounts', () => {
    share(shared, guest);
    addComment(db, me, card, 'By me');
    addComment(db, guest, card, 'By guest');
    updateEntry(db, me, card, { assigneeIds: [me.id, guest.id] });
    const data = exportWorkspace(db, me);
    expect(exportWorkspace(db, guest).comments).toEqual([]);
    importWorkspace(db, me, structuredClone(data));
    const [found] = getBoardDetail(db, me, ROOT_BOARD_ID)
      .columns.flatMap((c) => c.entries)
      .filter((e) => e.title === 'Outer');
    const boardIn = (id: string, title: string) =>
      getBoardDetail(db, me, id)
        .columns.flatMap((c) => c.entries)
        .find((e) => e.title === title)!;
    const entry = boardIn(boardIn(found.id, 'Shared').id, 'Card');
    expect(entry.assignees.map((p) => p.username)).toEqual(['me']);
    expect(listComments(db, me, entry.id)).toMatchObject([
      { body: 'By me', author: 'me', canEdit: true },
      { body: 'By guest', author: 'guest (imported)', canEdit: false, canDelete: true },
    ]);
    // Exports from before still work, and comments need an entry they can belong to
    const { comments, ...older } = structuredClone(data);
    expect(() => importWorkspace(db, me, older)).not.toThrow();
    comments[0].entry_id = inner;
    expect(() => importWorkspace(db, me, { ...data, comments })).toThrow(/comment on a missing/);
  });
});

describe('activity', () => {
  it('is only recorded on boards somebody else can see', () => {
    updateEntry(db, me, card, { title: 'Before' });
    share(shared, guest);
    expect(activity(me, shared)).toEqual([]);
    updateEntry(db, me, card, { title: 'After', dueDate: '2027-01-01' });
    updateEntry(db, guest, card, { assigneeIds: [me.id] });
    addComment(db, guest, card, 'Done');
    updateColumn(db, me, column(me, shared), { title: 'Todo' });
    const doing = createColumn(db, me, shared, 'Later').id;
    updateEntry(db, me, card, { columnId: doing });
    const trashId = deleteEntry(db, guest, card);
    restoreFromTrash(db, me, trashId);
    updateEntry(db, me, card, { isDone: true });
    updateEntry(db, guest, card, { isDone: false });
    updateColumn(db, me, doing, { marksDone: true, completeEntries: true });
    updateEntry(db, me, card, { archived: true });
    expect(sentences(guest, shared).toReversed()).toEqual([
      'me changed the title and due date of “After”',
      'guest assigned “After” to me',
      'guest commented on “After”',
      'me renamed the column “To Do” to “Todo”',
      'me added the column “Later”',
      'me moved “After” to “Later”',
      'guest deleted the card “After”',
      'me restored the card “After” from the trash',
      'me marked “After” as done',
      'guest marked “After” as not done',
      'me marked all entries in “Later” as done',
      'me archived “After”',
    ]);
  });

  it('counts repeated edits by one person as one', () => {
    share(shared, guest);
    updateEntry(db, me, card, { title: 'A' });
    updateEntry(db, me, card, { description: 'B' });
    expect(sentences(me, shared)).toEqual(['me changed the title and description of “A”']);
    updateEntry(db, guest, card, { title: 'C' });
    updateEntry(db, me, card, { title: 'D' });
    expect(activity(me, shared)).toHaveLength(3);
  });

  it('shows members only what happened since they got access', () => {
    share(shared, guest);
    updateEntry(db, me, card, { title: 'Early' });
    db.exec("UPDATE activity SET created_at = datetime('now', '-1 hour')");
    share(outer, other);
    expect(activity(other, shared)).toEqual([]);
    updateEntry(db, me, innerCard, { title: 'Late' });
    expect(activity(other, shared)).toMatchObject([{ title: 'Late', board: 'Inner' }]);
    expect(activity(me, shared)).toHaveLength(2);
    expect(() => activity(guest, outer)).toThrow(/not found/);
  });

  it('does not name boards out of sight', () => {
    share(shared, guest);
    share(outer, other);
    const secret = add(me, ROOT_BOARD_ID, 'Secret', 'board');
    updateEntry(db, me, card, { targetBoardId: secret });
    expect(sentences(guest, shared)).toEqual(['me moved “Card” away']);
    expect(activity(guest, shared)).toMatchObject([{ entryId: null }]);
    expect(JSON.stringify(activity(guest, shared))).not.toContain('Secret');
    updateEntry(db, me, card, { targetBoardId: shared });
    expect(sentences(guest, shared)[0]).toBe('me moved “Card” to this board, into “To Do”');
    expect(activity(guest, shared)[0]).toMatchObject({ entryId: card, boardId: shared });
  });

  it('starts over when a board moves to people who could not see it', () => {
    share(inner, guest);
    updateEntry(db, me, innerCard, { title: 'Old' });
    share(outer, other);
    const target = add(me, ROOT_BOARD_ID, 'Target', 'board');
    share(target, addUser(db, 'new'));
    updateEntry(db, me, inner, { targetBoardId: target });
    expect(activity(me, inner)).toEqual([]);
  });

  it('comes in pages and is removed after a while', () => {
    share(shared, guest);
    for (let i = 0; i < 60; i += 1) add(me, shared, `Card ${i}`);
    const first = listActivity(db, guest, shared);
    expect(first).toMatchObject({ hasMore: true });
    expect(first.items).toHaveLength(50);
    const rest = listActivity(db, guest, shared, first.items.at(-1)!.id);
    expect(rest).toMatchObject({ hasMore: false });
    expect(rest.items.at(-1)!.title).toBe('Card 0');
    db.exec("UPDATE activity SET created_at = datetime('now', '-91 days') WHERE title = 'Card 0'");
    expect(purgeOldActivity(db)).toBe(1);
  });
});

describe('schema v6', () => {
  it('leaves a trash item from before without comments or assignees', () => {
    const trashId = deleteEntry(db, me, card);
    db.exec(
      `UPDATE trash SET payload_json = json_remove(payload_json, '$.comments', '$.assignees')`,
    );
    expect(listTrash(db, me)).toHaveLength(1);
    restoreFromTrash(db, me, trashId);
    expect(getEntry(db, me, card)).toMatchObject({ assignees: [], commentCount: 0 });
  });
});

describe('times', () => {
  it('show the year only if it is another one', () => {
    const now = new Date(2026, 5, 1);
    expect(formatTime('2026-03-15 12:00:00', now)).toMatch(/^Mar 15, \d/);
    expect(formatTime('2025-03-15 12:00:00', now)).toMatch(/^Mar 15, 2025, \d/);
  });
});
