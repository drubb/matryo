import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { dueFilterRange } from '../src/lib/due-date.js';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, deleteEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { addComment, deleteComment, updateComment } from '../src/lib/server/comments.js';
import { migrateAndSeed, openDatabase, withTransaction } from '../src/lib/server/db.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { createLabel, listUsedLabels } from '../src/lib/server/labels.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { searchEntries } from '../src/lib/server/search.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import type { CreateEntryPayload, SearchFilters } from '../src/lib/types.js';
import { actorOf, addUser, openTestDb, UNDO_SINCE_V11, UNDO_V22, UNDO_V23 } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
let shared: string;

/** Labels and due dates cannot be set right away, so this takes two steps. */
function add(actor: Actor, boardId: string, input: Partial<CreateEntryPayload>, more = {}): string {
  const column = getBoardDetail(db, actor, boardId).columns[0].id;
  const { id } = createEntry(db, actor, column, { type: 'card', title: 'Card', ...input });
  if (Object.keys(more).length > 0) updateEntry(db, actor, id, more);
  return id;
}
const find = (actor: Actor, query: string, filters: SearchFilters = {}) =>
  searchEntries(db, actor, query, filters).map((hit) => hit.title);

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  shared = add(me, ROOT_BOARD_ID, { type: 'board', title: 'Shared' });
  setBoardMember(db, me, shared, guest.id, 'viewer');
});

describe('search in comments', () => {
  it('follows new, changed, and deleted comments', () => {
    const card = add(me, shared, { title: 'Invoice' });
    const first = addComment(db, me, card, 'The accountant called');
    const second = addComment(db, me, card, 'Paid by **transfer** today');
    expect(searchEntries(db, me, 'transf')).toMatchObject([
      { id: card, isComment: true, snippet: expect.stringContaining('transfer') },
    ]);
    // Terms can be spread over the title and several comments
    expect(find(me, 'invoice accountant transfer')).toEqual(['Invoice']);

    updateComment(db, me, card, second.id, 'Paid in cash');
    expect(find(me, 'transfer')).toEqual([]);
    expect(find(me, 'cash')).toEqual(['Invoice']);
    // Changing the entry leaves its comments in the index, and the other way around
    updateEntry(db, me, card, { title: 'Bill' });
    expect(find(me, 'bill cash')).toEqual(['Bill']);
    deleteComment(db, me, card, second.id);
    expect(find(me, 'cash')).toEqual([]);
    deleteComment(db, me, card, first.id);
    expect(find(me, 'accountant')).toEqual([]);
    expect(searchEntries(db, me, 'bill')).toMatchObject([{ isComment: false, snippet: '' }]);
  });

  it('ranks titles first and quotes comments only if the entry itself does not match', () => {
    const commented = add(me, shared, { title: 'Other' });
    addComment(db, me, commented, 'About the budget');
    const titled = add(me, shared, { title: 'Budget', description: 'Plan' });
    addComment(db, me, titled, 'The budget is fine');
    expect(searchEntries(db, me, 'budget')).toMatchObject([
      { id: titled, isComment: false, snippet: 'Plan' },
      { id: commented, isComment: true, snippet: 'About the budget' },
    ]);
  });

  it('finds comments that came back from the trash or from an export', () => {
    const card = add(me, shared, { title: 'Invoice' });
    addComment(db, me, card, 'Paid by transfer');
    const trashId = deleteEntry(db, me, card);
    expect(find(me, 'transfer')).toEqual([]);
    restoreFromTrash(db, me, trashId);
    expect(find(me, 'transfer')).toEqual(['Invoice']);
    importWorkspace(db, me, exportWorkspace(db, me));
    expect(find(me, 'transfer')).toEqual(['Invoice']);
  });

  it('only finds what the user can see', () => {
    addComment(db, me, add(me, shared, { title: 'Visible' }), 'transfer');
    addComment(db, me, add(me, ROOT_BOARD_ID, { title: 'Private' }), 'transfer');
    expect(find(guest, 'transfer')).toEqual(['Visible']);
    expect(find(addUser(db, 'other'), 'transfer')).toEqual([]);
  });

  it('indexes the comments that exist before the upgrade', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-search-'));
    try {
      const file = path.join(dir, 'matryo.db');
      ({ db, me } = openTestDb(file));
      const card = add(me, ROOT_BOARD_ID, { title: 'Invoice', description: 'Number 7' });
      addComment(db, me, card, 'Paid by transfer');
      add(me, ROOT_BOARD_ID, { title: 'No comments' });
      // The index as schema v8 had it
      db.exec(`
        ${UNDO_SINCE_V11}
        DROP TRIGGER comments_fts_insert;
        DROP TRIGGER comments_fts_update;
        DROP TRIGGER comments_fts_delete;
        DROP TRIGGER entries_fts_ai;
        DROP TABLE entries_fts;
        CREATE VIRTUAL TABLE entries_fts USING fts5(
          title, description, url, site_name, tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE TRIGGER entries_fts_ai AFTER INSERT ON entries BEGIN
          INSERT INTO entry_search_docs (entry_id) VALUES (new.id);
        END;
        PRAGMA user_version = 8;
      `);
      db.close();
      db = openDatabase(file);
      me = actorOf(db);
      expect(find(me, 'transfer')).toEqual(['Invoice']);
      expect(find(me, 'comments')).toEqual(['No comments']);
      updateEntry(db, me, card, { description: 'Number 8' });
      expect([find(me, '7'), find(me, '8 transfer')]).toEqual([[], ['Invoice']]);
      const later = add(me, ROOT_BOARD_ID, { title: 'Later' });
      addComment(db, me, later, 'New comment');
      expect(find(me, 'later new')).toEqual(['Later']);
      deleteEntry(db, me, card);
      expect(find(me, 'transfer')).toEqual([]);
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the search index', () => {
  let seed = 1;
  /** Some words are much more frequent than others, as in real texts, but always the same ones. */
  const words = (count: number) =>
    Array.from({ length: count }, () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return `w${Math.floor(30000 ** (seed / 2 ** 31))}`;
    }).join(' ');
  const check = () => db.exec(`INSERT INTO entries_fts (entries_fts) VALUES ('integrity-check')`);

  /** Deletes a card with many comments next to many other cards. */
  const deleteBigCard = () => {
    const card = add(me, ROOT_BOARD_ID, { title: 'Big', description: words(80) });
    withTransaction(db, () => {
      const column = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
      const insert = db.prepare(
        `INSERT INTO entries (id, column_id, type, title, description) VALUES (?, ?, 'card', ?, ?)`,
      );
      for (let i = 0; i < 500; i++) insert.run(`other-${i}`, column, `Other ${i}`, words(80));
    });
    for (let i = 0; i < 100; i++) addComment(db, me, card, words(20));
    db.exec(`INSERT INTO entries_fts (entries_fts) VALUES ('optimize')`);
    deleteEntry(db, me, card);
  };

  it('stays intact when a card with many comments is deleted', () => {
    deleteBigCard();
    expect(check).not.toThrow();
    expect(find(me, 'big')).toEqual([]);
    expect(find(me, 'other 77')).toEqual(['Other 77']);
  });

  it('is repaired if an earlier version has damaged it', () => {
    // The code of today needs the columns from schema v23, but the triggers are those of v21
    db.exec(`${UNDO_V22}
      ALTER TABLE entries ADD COLUMN done_at TEXT;
      ALTER TABLE columns ADD COLUMN marks_done INTEGER NOT NULL DEFAULT 0;
      INSERT INTO entries_fts (entries_fts, rank) VALUES ('secure-delete', 1);`);
    deleteBigCard();
    db.exec(`${UNDO_V23} PRAGMA user_version = 21;`);
    // The index is damaged now, at least with SQLite 3.54
    migrateAndSeed(db);
    expect(check).not.toThrow();
    expect(
      db.prepare(`SELECT v FROM entries_fts_config WHERE k = 'secure-delete'`).get(),
    ).toMatchObject({ v: 0 });
    expect(find(me, 'other 77')).toEqual(['Other 77']);
  });
});

describe('search filters', () => {
  it('work alone, with each other, and with a search term', () => {
    const urgent = createLabel(db, me, { name: 'Urgent', color: 'red' }).id;
    const idea = createLabel(db, me, { name: 'Idea', color: 'blue' }).id;
    const late = add(me, shared, { title: 'Late' }, { dueDate: '2026-03-01', labelIds: [urgent] });
    add(me, shared, { title: 'Soon' }, { dueDate: '2026-03-09', labelIds: [idea] });
    const link = { type: 'link', url: 'https://example.com/' } as const;
    add(me, ROOT_BOARD_ID, { ...link, title: 'Soon to read' }, { labelIds: [urgent, idea] });

    expect(find(me, '', { type: 'link' })).toEqual(['Soon to read']);
    expect(find(me, '', { type: 'board' })).toEqual(['Home', 'Shared']);
    // By date first, then the ones without a date
    expect(find(me, '', { labels: ['urgent'] })).toEqual(['Late', 'Soon to read']);
    expect(find(me, '', { labels: ['Urgent', 'Idea'] })).toHaveLength(3);
    expect(find(me, '', { dueTo: '2026-03-08' })).toEqual(['Late']);
    expect(find(me, '', { dueFrom: '2026-03-02', dueTo: '2026-03-09' })).toEqual(['Soon']);
    expect(find(me, 'soon', { due: 'none' })).toEqual(['Soon to read']);
    expect(find(me, 'soon', { labels: ['Urgent'], type: 'card' })).toEqual([]);
    updateEntry(db, me, late, { isDone: true });
    expect(find(me, '', { done: true })).toEqual(['Late']);
    expect(find(me, '', { dueTo: '2026-03-09', done: false })).toEqual(['Soon']);
    expect(searchEntries(db, me, 'late')[0].isDone).toBe(true);
    expect(find(me, '')).toEqual([]);
    // A term without any letters matches nothing, instead of being ignored
    expect(find(me, '???', { type: 'card' })).toEqual([]);
  });

  it('use labels by name, and list only names the user can see', () => {
    const urgent = createLabel(db, me, { name: 'Urgent', color: 'red' }).id;
    const secret = createLabel(db, me, { name: 'Secret', color: 'gray' }).id;
    createLabel(db, me, { name: 'Unused', color: 'gray' });
    const mine = createLabel(db, guest, { name: 'urgent', color: 'green' }).id;
    add(me, shared, { title: 'Shared card' }, { labelIds: [urgent] });
    add(me, ROOT_BOARD_ID, { title: 'Private card' }, { labelIds: [secret, urgent] });
    add(guest, ROOT_BOARD_ID, { title: 'Guest card' }, { labelIds: [mine] });

    expect(find(guest, '', { labels: ['Urgent'] })).toEqual(['Guest card', 'Shared card']);
    expect(find(guest, '', { labels: ['Secret'] })).toEqual([]);
    expect(listUsedLabels(db, guest)).toEqual([{ name: 'urgent', color: 'green' }]);
    expect(listUsedLabels(db, me).map((l) => l.name)).toEqual(['Secret', 'Urgent']);
  });

  it('take dates from the local calendar', () => {
    const now = new Date(2026, 2, 1, 0, 30);
    expect(dueFilterRange('overdue', now)).toEqual({ dueTo: '2026-02-28' });
    expect(dueFilterRange('week', now)).toEqual({ dueTo: '2026-03-08' });
    expect(dueFilterRange('none', now)).toEqual({ due: 'none' });
    expect(dueFilterRange('any', now)).toEqual({});
  });
});
