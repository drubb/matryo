import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { dueFilterRange } from '../src/lib/due-date.js';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, deleteEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { addComment, deleteComment, updateComment } from '../src/lib/server/comments.js';
import { openDatabase } from '../src/lib/server/db.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { createLabel, listUsedLabels } from '../src/lib/server/labels.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { searchEntries } from '../src/lib/server/search.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import type { CreateEntryPayload, SearchFilters } from '../src/lib/types.js';
import { actorOf, addUser, openTestDb } from './helpers.js';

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
        DROP TABLE entry_votes; DROP TABLE template_contents; DROP TABLE attachments; DROP TABLE entry_versions;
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

describe('search filters', () => {
  it('work alone, with each other, and with a search term', () => {
    const urgent = createLabel(db, me, { name: 'Urgent', color: 'red' }).id;
    const idea = createLabel(db, me, { name: 'Idea', color: 'blue' }).id;
    add(me, shared, { title: 'Late' }, { dueDate: '2026-03-01', labelIds: [urgent] });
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
