import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createSession, getSessionUser } from '../src/lib/server/auth.js';
import { createEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { LATEST_SCHEMA_VERSION, openDatabase } from '../src/lib/server/db.js';
import { subscribe } from '../src/lib/server/events.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import {
  createTemplate,
  createTemplateFromBoard,
  deleteTemplate,
  getTemplateDetail,
  listTemplates,
  updateTemplate,
} from '../src/lib/server/templates.js';
import { createTemplateSchema } from '../src/lib/server/schemas.js';
import { deleteUser, listUsers, updateUser } from '../src/lib/server/users.js';
import type { LiveEvent } from '../src/lib/types.js';
import { addUser, openTestDb, UNDO_SINCE_V11 } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;

const save = (actor: Actor, name: string, isShared = false) =>
  createTemplateFromBoard(db, actor, ROOT_BOARD_ID, { name, isShared }).id;
const BLOG = [{ title: 'Ideas' }, { title: 'Draft' }, { title: 'Live', marksDone: true }];
const names = (actor: Actor) => listTemplates(db, actor).map((t) => t.name);

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
});

describe('templates for everyone', () => {
  it('follow the own ones and say who they are from', () => {
    save(guest, 'For all', true);
    save(guest, 'Private');
    save(me, 'Mine');
    expect(names(me)).toEqual(['Kanban', 'Mine', 'For all']);
    expect(listTemplates(db, me).map((t) => t.owner?.username ?? null)).toEqual([
      null,
      null,
      'guest',
    ]);
    expect(listTemplates(db, guest).every((t) => t.owner === null)).toBe(true);
  });

  it('leave boards alone that were made from them', () => {
    const templateId = save(guest, 'For all', true);
    const { id: columnId } = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0];
    const board = createEntry(db, me, columnId, { type: 'board', title: 'New', templateId });
    updateTemplate(db, guest, templateId, { isShared: false });
    deleteTemplate(db, guest, templateId);
    expect(getBoardDetail(db, me, board.id).columns).toHaveLength(3);
    expect(() =>
      createEntry(db, me, columnId, { type: 'board', title: 'Late', templateId }),
    ).toThrowError('Template not found');
  });

  it('stay when an account is disabled, and go when it is deleted', () => {
    save(guest, 'For all', true);
    expect(listUsers(db).map((u) => u.sharedTemplates)).toEqual([1, 0]);
    updateUser(db, guest.id, { disabled: true });
    expect(names(me)).toContain('For all');
    deleteUser(db, guest.id);
    expect(names(me)).toEqual(['Kanban']);
  });

  it('are exported only by their owner, and are private after an import', () => {
    save(guest, 'For all', true);
    expect(JSON.stringify(exportWorkspace(db, me))).not.toContain('For all');
    importWorkspace(db, guest, exportWorkspace(db, guest));
    expect(names(guest).toSorted()).toEqual(['For all', 'Kanban']);
    expect(names(me)).toEqual(['Kanban']);
  });

  it('show up and disappear on open pages', async () => {
    const { tokenHash } = getSessionUser(db, createSession(db, me.id))!;
    let events: LiveEvent[] = [];
    const stop = subscribe({
      db,
      actor: me,
      sessionHash: tokenHash,
      client: null,
      send: (e) => events.push(e),
      close: () => {},
    });
    const take = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      const taken = events;
      events = [];
      return taken;
    };
    await take();
    const update = { boards: [], sidebar: true, lostAccess: false, details: [], inbox: false };

    const id = save(guest, 'Template');
    expect(await take()).toEqual([]);
    updateTemplate(db, guest, id, { isShared: true });
    expect(await take()).toEqual([update]);
    updateTemplate(db, guest, id, { isShared: true });
    expect(await take()).toEqual([]);
    updateTemplate(db, guest, id, { name: 'Renamed' });
    expect(await take()).toEqual([update]);
    importWorkspace(db, guest, exportWorkspace(db, guest));
    expect(await take()).toEqual([update]);
    save(guest, 'Another', true);
    expect(await take()).toEqual([update]);
    deleteUser(db, guest.id);
    expect(await take()).toEqual([update]);
    stop();
  });
});

describe('a template without a board', () => {
  it('has the columns in their order, for boards and for changes', () => {
    const { id } = createTemplate(db, me, { name: ' Blog ', columns: BLOG });
    expect(listTemplates(db, me).find((t) => t.id === id)).toMatchObject({
      name: 'Blog',
      columns: ['Ideas', 'Draft', 'Live'],
      entryCount: 0,
      isShared: false,
    });
    expect(names(guest)).not.toContain('Blog');
    const home = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
    const board = createEntry(db, me, home, { type: 'board', title: 'New', templateId: id });
    expect(getBoardDetail(db, me, board.id).columns.map((c) => [c.title, c.marksDone])).toEqual([
      ['Ideas', false],
      ['Draft', false],
      ['Live', true],
    ]);
    createTemplate(db, me, { name: 'For all', columns: [], isShared: true });
    expect(names(guest)).toContain('For all');
  });

  it('needs either columns or a board', () => {
    const parse = (input: object) => createTemplateSchema.safeParse({ name: 'x', ...input });
    expect(parse({ columns: [] }).success).toBe(true);
    expect(parse({ boardId: 'root' }).success).toBe(true);
    expect(parse({}).success).toBe(false);
    expect(parse({ boardId: 'root', columns: [] }).success).toBe(false);
    expect(parse({ columns: [{ title: ' ' }] }).success).toBe(false);
    expect(parse({ columns: [{ title: 'x' }] }).data?.columns).toEqual([
      { title: 'x', marksDone: false },
    ]);
  });
});

describe('changing a template', () => {
  let boardId: string;
  let templateId: string;
  const columnsOf = (id: string) =>
    getBoardDetail(db, me, id).columns.map((c) => [c.title, c.entries.map((e) => e.title)]);
  const createBoard = (title = 'New') =>
    createEntry(db, me, getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id, {
      type: 'board',
      title,
      templateId,
    }).id;
  const change = (
    after: Array<[title: string, from: number | null, marksDone?: boolean]>,
    actor = me,
  ) =>
    updateTemplate(db, actor, templateId, {
      columns: {
        before: getTemplateDetail(db, actor, templateId).columns,
        after: after.map(([title, from, marksDone = false]) => ({ title, from, marksDone })),
      },
    });

  beforeEach(() => {
    const home = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
    boardId = createEntry(db, me, home, { type: 'board', title: 'Source' }).id;
    const [todo, , done] = getBoardDetail(db, me, boardId).columns;
    createEntry(db, me, todo.id, { type: 'card', title: 'Plan' });
    const inner = createEntry(db, me, done.id, { type: 'collection', title: 'Inside' }).id;
    createEntry(db, me, getBoardDetail(db, me, inner).columns[0].id, {
      type: 'card',
      title: 'Deep',
    });
    templateId = createTemplateFromBoard(db, me, boardId, {
      name: 'Project',
      includeEntries: true,
    }).id;
  });

  it('keeps entries in their columns, whatever these are called and wherever they are', () => {
    expect(getTemplateDetail(db, me, templateId).columns).toEqual([
      { title: 'To Do', marksDone: false, entryCount: 1 },
      { title: 'In Progress', marksDone: false, entryCount: 0 },
      { title: 'Done', marksDone: true, entryCount: 2 },
    ]);
    const changed = change([
      ['Finished', 2],
      ['Ideas', null],
      ['To Do', 0],
    ]);
    expect(changed).toMatchObject({ columns: ['Finished', 'Ideas', 'To Do'], entryCount: 3 });
    expect(columnsOf(createBoard())).toEqual([
      ['Finished', ['Inside']],
      ['Ideas', []],
      ['To Do', ['Plan']],
    ]);
  });

  it('remembers which columns mark entries as done, but not that entries are done', () => {
    const marksOf = (id: string) => getBoardDetail(db, me, id).columns.map((c) => c.marksDone);
    const copy = createBoard();
    expect(marksOf(copy)).toEqual([false, false, true]);
    expect(getBoardDetail(db, me, copy).columns[2].entries[0].isDone).toBe(false);
    change([
      ['To Do', 0, true],
      ['Done', 2],
    ]);
    expect(marksOf(createBoard())).toEqual([true, false]);
    // Without entries, a template is stored in another way
    change([
      ['New', null],
      ['Finished', null, true],
    ]);
    importWorkspace(db, me, exportWorkspace(db, me));
    templateId = listTemplates(db, me).find((t) => t.name === 'Project')!.id;
    expect(getTemplateDetail(db, me, templateId).columns).toEqual([
      { title: 'New', marksDone: false, entryCount: 0 },
      { title: 'Finished', marksDone: true, entryCount: 0 },
    ]);
    expect(marksOf(createBoard())).toEqual([false, true]);
  });

  it('removes entries together with their column', () => {
    expect(change([['To Do', 0]]).entryCount).toBe(1);
    expect(change([['Empty', null]])).toMatchObject({ columns: ['Empty'], entryCount: 0 });
    expect(db.prepare('SELECT * FROM template_contents').all()).toEqual([]);
    expect(columnsOf(createBoard())).toEqual([['Empty', []]]);
    expect(change([])).toMatchObject({ columns: [] });
    expect(columnsOf(createBoard())).toEqual([]);
  });

  it('changes neither existing boards nor the one it was saved from', () => {
    const copy = createBoard();
    const entry = getBoardDetail(db, me, copy).columns[0].entries[0];
    updateEntry(db, me, entry.id, { title: 'Plan B' });
    const before = [getBoardDetail(db, me, boardId), getBoardDetail(db, me, copy)];
    change([['Other', null]]);
    updateTemplate(db, me, templateId, { name: 'Renamed', description: 'x' });
    expect([getBoardDetail(db, me, boardId), getBoardDetail(db, me, copy)]).toEqual(before);
  });

  it('takes the name and description, and leaves out what is not sent', () => {
    updateTemplate(db, me, templateId, { name: 'Renamed' });
    updateTemplate(db, me, templateId, { description: 'For clients' });
    expect(getTemplateDetail(db, me, templateId)).toMatchObject({
      name: 'Renamed',
      description: 'For clients',
      entryCount: 3,
      isShared: false,
    });
  });

  it('refuses changes that are based on other columns', () => {
    const { columns } = getTemplateDetail(db, me, templateId);
    change([
      ['To Do', null],
      ['In Progress', 1],
      ['Done', 2],
    ]);
    const before = getTemplateDetail(db, me, templateId);
    const attempt = (from: Array<number | null>, base = before.columns) =>
      updateTemplate(db, me, templateId, {
        name: 'Never',
        columns: {
          before: base,
          after: from.map((f) => ({ title: 'x', marksDone: false, from: f })),
        },
      });
    // The titles are the same, but not the entries
    expect(() => attempt([0], columns)).toThrowError('changed somewhere else');
    expect(() => attempt([3])).toThrowError('changed somewhere else');
    expect(() => attempt([1, 1])).toThrowError('changed somewhere else');
    expect(getTemplateDetail(db, me, templateId)).toEqual(before);
  });

  it('is only possible for the person who saved it', () => {
    updateTemplate(db, me, templateId, { isShared: true });
    expect(() => change([], guest)).toThrowError('Only the person');
    expect(() => updateTemplate(db, guest, templateId, { name: 'x' })).toThrowError(
      'Only the person',
    );
    expect(getTemplateDetail(db, guest, templateId)).toMatchObject({ name: 'Project' });
  });

  it('is part of an export', () => {
    change([
      ['Finished', 2],
      ['To Do', 0],
    ]);
    importWorkspace(db, me, exportWorkspace(db, me));
    templateId = listTemplates(db, me).find((t) => t.name === 'Project')!.id;
    expect(columnsOf(createBoard())).toEqual([
      ['Finished', ['Inside']],
      ['To Do', ['Plan']],
    ]);
  });
});

describe('schema v7', () => {
  it('keeps existing templates private', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-templates-'));
    try {
      const file = path.join(dir, 'matryo.db');
      const old = openTestDb(file).db;
      old.exec(`
        ALTER TABLE templates DROP COLUMN is_shared;
        ${UNDO_SINCE_V11}
        DROP TRIGGER comments_fts_insert;
        DROP TRIGGER comments_fts_update;
        DROP TRIGGER comments_fts_delete;
        PRAGMA user_version = 6;
      `);
      old.close();
      const migrated = openDatabase(file);
      expect(migrated.prepare('PRAGMA user_version').get()).toEqual({
        user_version: LATEST_SCHEMA_VERSION,
      });
      expect(migrated.prepare('SELECT name, is_shared FROM templates').all()).toEqual([
        { name: 'Kanban', is_shared: 0 },
      ]);
      migrated.close();
      expect(fs.readdirSync(dir).some((name) => name.includes('.bak-v6-'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
