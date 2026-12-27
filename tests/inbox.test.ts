import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { describeInboxItem } from '../src/lib/inbox-text.js';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  createEntry,
  deleteEntry,
  duplicateEntry,
  getBoardDetail,
  updateEntry,
} from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { openDatabase } from '../src/lib/server/db.js';
import { exportWorkspace } from '../src/lib/server/export.js';
import { countUnread, listInbox, markAsRead, purgeOldInboxItems } from '../src/lib/server/inbox.js';
import { removeBoardMember, setBoardMember } from '../src/lib/server/members.js';
import { updateSettings } from '../src/lib/server/settings.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { deleteUser, updateUser } from '../src/lib/server/users.js';
import { addUser, openTestDb, UNDO_SINCE_V11 } from './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let db: DatabaseSync;
let me: Actor;
let anna: Actor;
let ben: Actor;
let outer: string;
let board: string;
let card: string;

const firstColumn = (id: string, actor = me) => getBoardDetail(db, actor, id).columns[0].id;
const add = (actor: Actor, boardId: string, title: string, type: 'card' | 'board' = 'card') =>
  createEntry(db, actor, firstColumn(boardId, actor), { type, title }).id;
const inbox = (actor: Actor) =>
  listInbox(db, actor).items.map((i) => `${describeInboxItem(i)}: ${i.entry.title}`);
const assign = (actor: Actor, id: string, ...people: Actor[]) =>
  updateEntry(db, actor, id, { assigneeIds: people.map((p) => p.id) });

beforeEach(() => {
  ({ db, me } = openTestDb());
  anna = addUser(db, 'anna');
  ben = addUser(db, 'ben');
  outer = add(me, ROOT_BOARD_ID, 'Outer', 'board');
  board = add(me, outer, 'Board', 'board');
  card = add(me, board, 'Card');
  setBoardMember(db, me, board, anna.id, 'editor');
  setBoardMember(db, me, board, ben.id, 'viewer');
  for (const person of [anna, ben]) markAsRead(db, person, { upTo: 1000 });
  db.exec('DELETE FROM inbox_items');
});

describe('the inbox', () => {
  it('tells about assignments by others, until they end', () => {
    assign(me, card, me, anna);
    expect(inbox(anna)).toEqual(['me assigned you: Card']);
    expect(inbox(me)).toEqual([]);
    expect(listInbox(db, anna).items[0]).toMatchObject({
      // The board around the shared one stays unknown
      location: 'Board › To Do',
      entry: { boardId: board },
      isRead: false,
    });
    assign(me, card);
    expect(inbox(anna)).toEqual([]);

    // Once read, an item is history
    assign(me, card, anna);
    markAsRead(db, anna, { upTo: 1000 });
    assign(me, card);
    expect(inbox(anna)).toHaveLength(1);
  });

  it('tells about shared boards and changed access', () => {
    const second = add(me, ROOT_BOARD_ID, 'Second', 'board');
    setBoardMember(db, me, second, ben.id, 'viewer');
    setBoardMember(db, me, second, ben.id, 'viewer');
    expect(inbox(ben)).toEqual(['me shared this board with you: Second']);
    expect(listInbox(db, ben).items[0].location).toBeNull();
    setBoardMember(db, me, second, ben.id, 'editor');
    expect(inbox(ben)[0]).toBe('me changed your access, you can edit this board now: Second');
    setBoardMember(db, me, second, ben.id, 'viewer');
    expect(inbox(ben)[0]).toBe('me changed your access, you can view this board now: Second');
    expect(inbox(ben)).toHaveLength(2);
  });

  it('tells everyone who has to do with an entry about comments', () => {
    addComment(db, anna, card, 'One');
    expect(inbox(me)).toEqual(['anna commented: Card']);
    expect([...inbox(anna), ...inbox(ben)]).toEqual([]);

    assign(me, card, ben);
    markAsRead(db, ben, { upTo: 1000 });
    addComment(db, me, card, 'Two');
    addComment(db, me, card, 'Three');
    expect(inbox(anna)).toEqual(['2 new comments, the last one by me: Card']);
    expect(inbox(ben)[0]).toBe('2 new comments, the last one by me: Card');
    markAsRead(db, anna, { ids: [listInbox(db, anna).items[0].id] });
    addComment(db, me, card, 'Four');
    expect(inbox(anna)).toEqual(['me commented: Card', '2 new comments, the last one by me: Card']);
  });

  it('asks the creator about comments, or the owner if nobody knows them', () => {
    const annas = add(anna, board, 'By Anna');
    addComment(db, me, annas, 'Hi');
    expect(inbox(anna)).toEqual(['me commented: By Anna']);
    const copy = duplicateEntry(db, anna, card).id;
    addComment(db, me, copy, 'Hi');
    expect(inbox(anna)[0]).toBe('me commented: Card (copy)');

    db.prepare('UPDATE entries SET created_by = NULL WHERE id = ?').run(card);
    addComment(db, anna, card, 'Hi');
    expect(inbox(me)).toEqual(['anna commented: Card']);
  });

  it('shows nothing about what somebody can no longer see', () => {
    assign(me, card, anna);
    addComment(db, me, card, 'Hi');
    expect(countUnread(db, anna)).toBe(2);
    updateEntry(db, me, card, { columnId: firstColumn(outer) });
    expect(inbox(anna)).toEqual([]);

    const other = add(me, board, 'Other');
    assign(me, other, anna);
    removeBoardMember(db, me, board, anna.id);
    expect(inbox(anna)).toEqual([]);
    expect(countUnread(db, anna)).toBe(0);
    setBoardMember(db, me, board, anna.id, 'viewer');
    expect(inbox(anna)).toEqual(['me shared this board with you: Board']);

    // Also if an item was left behind
    db.prepare('DELETE FROM board_members WHERE user_id = ?').run(anna.id);
    expect(inbox(anna)).toEqual([]);
    expect(countUnread(db, anna)).toBe(0);
  });

  it('can be marked as read, without touching the items of others', () => {
    assign(me, card, anna, ben);
    const second = add(me, board, 'Second');
    assign(me, second, anna);
    const [newest, oldest] = listInbox(db, anna).items;
    markAsRead(db, ben, { ids: [newest.id, oldest.id] });
    expect(countUnread(db, anna)).toBe(2);
    markAsRead(db, anna, { upTo: oldest.id });
    expect(listInbox(db, anna).items.map((i) => i.isRead)).toEqual([false, true]);
    expect(listInbox(db, anna, 1)).toMatchObject({ items: [{ id: newest.id }], hasMore: true });
  });

  it('leaves out what a user does not want to know, and disabled accounts', () => {
    updateSettings(db, anna, { inboxAssigned: false, inboxShared: false });
    updateUser(db, ben.id, { disabled: true });
    assign(me, card, anna);
    setBoardMember(db, me, board, anna.id, 'viewer');
    expect(inbox(anna)).toEqual([]);
    addComment(db, me, card, 'Hi');
    expect(inbox(anna)).toEqual(['me commented: Card']);
    setBoardMember(db, me, board, ben.id, 'editor');
    expect(inbox(ben)).toEqual([]);
  });

  it('comes back with an entry from the trash, for those who can see it', () => {
    assign(me, card, anna, ben);
    markAsRead(db, ben, { upTo: 1000 });
    const trashId = deleteEntry(db, me, card);
    expect(inbox(anna)).toEqual([]);
    removeBoardMember(db, me, board, anna.id);
    restoreFromTrash(db, me, trashId);
    expect(inbox(anna)).toEqual([]);
    expect(listInbox(db, ben).items).toMatchObject([{ isRead: true, kind: 'assigned' }]);
  });

  it('forgets old items, and names nobody whose account is gone', () => {
    const helper = addUser(db, 'helper');
    setBoardMember(db, me, board, helper.id, 'editor');
    assign(helper, card, anna);
    deleteUser(db, helper.id);
    expect(inbox(anna)).toEqual(['Deleted account assigned you: Card']);
    expect(purgeOldInboxItems(db)).toBe(0);
    db.exec(`UPDATE inbox_items SET created_at = datetime('now', '-91 days')`);
    expect(purgeOldInboxItems(db)).toBe(1);
  });

  it('is not part of an export', () => {
    expect(JSON.stringify(exportWorkspace(db, me))).not.toContain('created_by');
  });

  it('learns from the activity log who created older entries', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-inbox-'));
    try {
      const file = path.join(dir, 'matryo.db');
      const old = openTestDb(file);
      const home = getBoardDetail(old.db, old.me, ROOT_BOARD_ID).columns[0].id;
      const known = createEntry(old.db, old.me, home, { type: 'card', title: 'Known' }).id;
      old.db
        .prepare(
          `INSERT INTO activity (board_id, user_id, kind, subject_id, subject_type, title, detail_json)
           VALUES (?, ?, 'created', ?, 'card', 'Known', '{}')`,
        )
        .run(old.me.rootBoardId, old.me.id, known);
      old.db.exec(`${UNDO_SINCE_V11} PRAGMA user_version = 10`);
      old.db.close();
      const migrated = openDatabase(file);
      const rows = migrated
        .prepare('SELECT title, created_by FROM entries WHERE created_by IS NOT NULL')
        .all();
      expect(rows).toEqual([{ title: 'Known', created_by: old.me.id }]);
      migrated.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
