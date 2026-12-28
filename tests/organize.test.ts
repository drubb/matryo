import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  convertContainer,
  createEntry,
  deleteEntry,
  getBoardDetail,
  getBoardTree,
  getEntry,
  listArchivedEntries,
  updateEntry,
} from '../src/lib/server/boards.js';
import { createColumn, deleteColumn, updateColumn } from '../src/lib/server/columns.js';
import { listFavorites } from '../src/lib/server/favorites.js';
import { searchEntries } from '../src/lib/server/search.js';
import { backupBeforeImport } from '../src/lib/server/db.js';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { openTestDb } from './helpers.js';
import {
  exportWorkspace,
  imagesInJson,
  importWorkspace,
  parseWorkspaceExport,
  streamWorkspaceExport,
  writeImportedUploads,
} from '../src/lib/server/export.js';
import { createLabel, deleteLabel, listLabels, updateLabel } from '../src/lib/server/labels.js';
import {
  emptyTrash,
  listTrash,
  purgeExpiredTrash,
  restoreFromTrash,
} from '../src/lib/server/trash.js';
import { registerUpload } from '../src/lib/server/upload-access.js';
import { cleanupOrphanedUploads } from '../src/lib/server/uploads.js';
import { updateEntrySchema } from '../src/lib/server/schemas.js';

let db: DatabaseSync;
let me: Actor;
let columnId: string;
const card = (title: string, column = columnId, description = '') =>
  createEntry(db, me, column, { type: 'card', title, description });
const titles = (boardId = ROOT_BOARD_ID, index = 0) =>
  getBoardDetail(db, me, boardId).columns[index].entries.map((e) => e.title);

beforeEach(() => {
  ({ db, me } = openTestDb());
  columnId = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
});

describe('trash', () => {
  it('restores a nested board with its content, labels, and position', () => {
    card('A');
    const board = createEntry(db, me, columnId, { type: 'board', title: 'Project' });
    card('C');
    const inner = getBoardDetail(db, me, board.id).columns[1].id;
    const nested = card('Nested', inner, 'findme');
    const label = createLabel(db, me, { name: 'Urgent', color: 'red' });
    updateEntry(db, me, nested.id, { labelIds: [label.id], dueDate: '2027-01-31' });
    const before = getBoardDetail(db, me, board.id);

    const trashId = deleteEntry(db, me, board.id);
    expect(titles()).toEqual(['A', 'C']);
    expect(searchEntries(db, me, 'findme')).toEqual([]);
    expect(listTrash(db, me)).toMatchObject([
      { id: trashId, type: 'board', title: 'Project', location: 'Home › To Do', itemCount: 1 },
    ]);

    expect(restoreFromTrash(db, me, trashId)).toMatchObject({
      id: board.id,
      boardId: ROOT_BOARD_ID,
    });
    expect(titles()).toEqual(['A', 'Project', 'C']);
    expect(getBoardDetail(db, me, board.id)).toEqual(before);
    expect(searchEntries(db, me, 'findme')).toHaveLength(1);
    expect(listTrash(db, me)).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(() => restoreFromTrash(db, me, trashId)).toThrow(/no longer in the trash/);
  });

  it('restores columns in place', () => {
    card('Inside');
    const before = getBoardDetail(db, me, ROOT_BOARD_ID).columns.map((c) => c.title);
    const trashId = deleteColumn(db, me, columnId);
    expect(getBoardDetail(db, me, ROOT_BOARD_ID).columns).toHaveLength(before.length - 1);
    restoreFromTrash(db, me, trashId);
    expect(getBoardDetail(db, me, ROOT_BOARD_ID).columns.map((c) => c.title)).toEqual(before);
    expect(titles()).toEqual(['Inside']);
  });

  it('falls back to Home when the original place is gone', () => {
    const board = createEntry(db, me, columnId, { type: 'board', title: 'Gone' });
    const inner = getBoardDetail(db, me, board.id).columns[0].id;
    const orphan = card('Orphan', inner);
    const extra = createColumn(db, me, board.id, 'Extra');
    const cardTrash = deleteEntry(db, me, orphan.id);
    const columnTrash = deleteColumn(db, me, extra.id);
    deleteEntry(db, me, board.id);

    expect(restoreFromTrash(db, me, cardTrash).boardId).toBe(ROOT_BOARD_ID);
    expect(restoreFromTrash(db, me, columnTrash).boardId).toBe(ROOT_BOARD_ID);
    expect(titles()).toEqual(['Orphan']);
    expect(getBoardDetail(db, me, ROOT_BOARD_ID).columns.map((c) => c.title)).toContain('Extra');
  });

  it('gives back only the entries of a column when Home is a collection', () => {
    card('Inside');
    const second = card('Archived');
    updateEntry(db, me, second.id, { archived: true });
    updateColumn(db, me, columnId, { isFavorite: true });
    const other = getBoardDetail(db, me, ROOT_BOARD_ID).columns[1].id;
    card('Stays', other);
    const trashId = deleteColumn(db, me, columnId);
    convertContainer(db, me, ROOT_BOARD_ID, { targetType: 'collection' });

    expect(restoreFromTrash(db, me, trashId).boardId).toBe(ROOT_BOARD_ID);
    const { columns } = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(columns.map((c) => c.entries.map((e) => e.title))).toEqual([['Stays', 'Inside']]);
    expect(listArchivedEntries(db, me, ROOT_BOARD_ID).map((e) => e.title)).toEqual(['Archived']);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('empties and expires items', () => {
    deleteEntry(db, me, card('Old').id);
    db.prepare(`UPDATE trash SET deleted_at = datetime('now', '-31 days')`).run();
    deleteEntry(db, me, card('New').id);
    expect(purgeExpiredTrash(db)).toBe(1);
    expect(listTrash(db, me).map((t) => t.title)).toEqual(['New']);
    expect(emptyTrash(db, me)).toBe(1);
  });

  it('keeps images that only the trash refers to', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-trash-'));
    try {
      const name = '44444444-4444-4444-4444-444444444444.png';
      const file = path.join(dir, name);
      fs.writeFileSync(file, 'x');
      fs.utimesSync(file, 0, 0);
      card('Other');
      deleteEntry(db, me, card('Pic', columnId, `![p](/api/uploads/${name})`).id);
      expect((await cleanupOrphanedUploads(db, { dir })).trashed).toBe(0);
      emptyTrash(db, me);
      expect((await cleanupOrphanedUploads(db, { dir })).trashed).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('labels, due dates, archive, and revisions', () => {
  it('manages labels', () => {
    const urgent = createLabel(db, me, { name: 'Urgent', color: 'red' });
    const later = createLabel(db, me, { name: 'later', color: 'gray' });
    expect(() => createLabel(db, me, { name: 'URGENT', color: 'blue' })).toThrow(/already exists/);
    expect(() => updateLabel(db, me, later.id, { name: 'urgent' })).toThrow(/already exists/);
    expect(updateLabel(db, me, urgent.id, { name: 'URGENT' }).name).toBe('URGENT');

    const entry = card('X');
    updateEntry(db, me, entry.id, { labelIds: [urgent.id, later.id, urgent.id] });
    expect(getEntry(db, me, entry.id).labelIds.toSorted()).toEqual(
      [urgent.id, later.id].toSorted(),
    );
    expect(() => updateEntry(db, me, entry.id, { labelIds: ['nope'] })).toThrow(/Label not found/);
    expect(listLabels(db, me).map((l) => [l.name, l.usageCount])).toEqual([
      ['later', 1],
      ['URGENT', 1],
    ]);
    deleteLabel(db, me, urgent.id);
    expect(getEntry(db, me, entry.id).labelIds).toEqual([later.id]);
  });

  it('validates due dates', () => {
    expect(updateEntrySchema.safeParse({ dueDate: '2028-02-29' }).success).toBe(true);
    expect(updateEntrySchema.safeParse({ dueDate: null }).success).toBe(true);
    for (const dueDate of ['2027-02-29', '2027-13-01', 'tomorrow', '']) {
      expect(updateEntrySchema.safeParse({ dueDate }).success, dueDate).toBe(false);
    }
    expect(updateEntrySchema.safeParse({ expectedRevision: 1 }).success).toBe(false);
  });

  it('hides archived entries from boards, the tree, counts, and favorites', () => {
    const a = card('A');
    const board = createEntry(db, me, columnId, { type: 'board', title: 'Old project' });
    const nested = createEntry(db, me, getBoardDetail(db, me, board.id).columns[0].id, {
      type: 'board',
      title: 'Child',
    });
    card('C');
    updateEntry(db, me, nested.id, { isFavorite: true });
    expect(listFavorites(db, me)).toHaveLength(1);

    updateEntry(db, me, board.id, { archived: true });
    const detail = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(detail.columns[0].entries.map((e) => [e.title, e.position])).toEqual([
      ['A', 0],
      ['C', 1],
    ]);
    expect(detail.archivedCount).toBe(1);
    expect(getBoardTree(db, me)).toHaveLength(1);
    expect(getBoardTree(db, me)[0].columns[0].boards).toEqual([]);
    expect(listFavorites(db, me)).toEqual([]);
    expect(searchEntries(db, me, 'Child')[0].archived).toBe(true);
    expect(searchEntries(db, me, 'A').find((r) => r.id === a.id)?.archived).toBe(false);
    expect(listArchivedEntries(db, me, ROOT_BOARD_ID).map((e) => e.title)).toEqual(['Old project']);

    expect(() => updateEntry(db, me, board.id, { position: 0 })).toThrow(/archive/);
    updateEntry(db, me, board.id, { archived: false, position: 1 });
    expect(titles()).toEqual(['A', 'Old project', 'C']);
    expect(getBoardTree(db, me)[0].columns[0].boards[0].columns[0].boards[0].title).toBe('Child');
    expect(() => updateEntry(db, me, ROOT_BOARD_ID, { archived: true })).toThrow(/root board/);
  });

  it('rejects edits based on an outdated revision', () => {
    const entry = card('Draft');
    expect(updateEntry(db, me, entry.id, { isFavorite: true }).revision).toBe(1);
    expect(updateEntry(db, me, entry.id, { title: 'Draft' }).revision).toBe(1);
    expect(updateEntry(db, me, entry.id, { title: 'V2', expectedRevision: 1 }).revision).toBe(2);
    expect(() => updateEntry(db, me, entry.id, { title: 'V3', expectedRevision: 1 })).toThrow(
      /changed somewhere else/,
    );
    expect(getEntry(db, me, entry.id).title).toBe('V2');
  });

  it('refuses link data on other entries', () => {
    const entry = card('Plain');
    expect(() => updateEntry(db, me, entry.id, { url: 'https://example.com' })).toThrow(
      /Only links/,
    );
    expect(updateEntry(db, me, entry.id, { title: 'Ok', url: null }).title).toBe('Ok');
  });

  it('shortens entries for board pages', () => {
    card('Long', columnId, `- [x] done\n- [ ] open\n\n${'word '.repeat(5000)}`);
    const entry = getBoardDetail(db, me, ROOT_BOARD_ID, { compact: true }).columns[0].entries[0];
    expect(entry.description).toBe('');
    expect(entry.summary).toMatchObject({ tasksTotal: 2, tasksDone: 1 });
    expect(JSON.stringify(entry).length).toBeLessThan(1500);
    expect(getEntry(db, me, entry.id).description.length).toBeGreaterThan(20000);
  });
});

describe('export, import, and migration', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-data-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('round-trips labels, due dates, archive state, and images', async () => {
    const name = '55555555-5555-5555-5555-555555555555.png';
    const uploads = path.join(dir, 'uploads');
    fs.mkdirSync(uploads);
    fs.writeFileSync(path.join(uploads, name), Buffer.from([1, 2, 3, 255]));
    registerUpload(db, name, me.id);
    const label = createLabel(db, me, { name: 'L', color: 'teal' });
    const missing = '66666666-6666-6666-6666-666666666666.png';
    const entry = card('Pic', columnId, `![p](/api/uploads/${name}) ![q](/api/uploads/${missing})`);
    updateEntry(db, me, entry.id, { labelIds: [label.id], dueDate: '2027-05-01', archived: true });

    let text = '';
    for await (const chunk of streamWorkspaceExport(db, me, uploads)) text += chunk;
    const data = parseWorkspaceExport(JSON.parse(text));
    expect(data.uploads.map((u) => u.name)).toEqual([name]);

    const target = path.join(dir, 'restored');
    const names = new Map([[name, name]]);
    expect(await writeImportedUploads(imagesInJson(data), names, target)).toBe(1);
    expect(await writeImportedUploads(imagesInJson(data), names, target)).toBe(0);
    expect([...fs.readFileSync(path.join(target, name))]).toEqual([1, 2, 3, 255]);

    const { db: other, me: otherMe } = openTestDb();
    importWorkspace(other, otherMe, data);
    expect(getEntry(other, otherMe, entry.id)).toEqual(getEntry(db, me, entry.id));
    expect(listLabels(other, otherMe)).toEqual(listLabels(db, me));
    expect(() =>
      parseWorkspaceExport({ ...data, uploads: [{ name: '../../etc/passwd', data: '' }] }),
    ).toThrow(/Invalid export file/);
    expect(() =>
      parseWorkspaceExport({ ...data, entry_labels: [{ entry_id: entry.id, label_id: 'x' }] }),
    ).toThrow(/missing entry/);
  });

  it('keeps Home as a collection, in both directions', () => {
    card('Tile');
    const asBoard = JSON.parse(JSON.stringify(exportWorkspace(db, me)));
    convertContainer(db, me, ROOT_BOARD_ID, { targetType: 'collection' });
    const asCollection = JSON.parse(JSON.stringify(exportWorkspace(db, me)));

    const { db: other, me: otherMe } = openTestDb();
    const home = () => getBoardDetail(other, otherMe, ROOT_BOARD_ID);
    importWorkspace(other, otherMe, asCollection);
    expect(home().board.type).toBe('collection');
    expect(home().columns.map((c) => c.entries.map((e) => e.title))).toEqual([['Tile']]);
    importWorkspace(other, otherMe, asBoard);
    expect(home().board.type).toBe('board');
    expect(home().columns.length).toBeGreaterThan(1);

    asCollection.columns.push({ ...asCollection.columns[0], id: 'second' });
    expect(() => parseWorkspaceExport(asCollection)).toThrow(/exactly 1 internal column/);
  });

  it('imports exports made before labels existed', () => {
    const exported = JSON.parse(JSON.stringify(exportWorkspace(db, me))) as Record<string, unknown>;
    delete exported.labels;
    delete exported.entry_labels;
    for (const e of exported.entries as Array<Record<string, unknown>>) {
      delete e.due_date;
      delete e.archived_at;
      delete e.revision;
    }
    expect(importWorkspace(db, me, exported).entries).toBe(1);
  });

  it('snapshots the database before an import and keeps the newest five', () => {
    expect(backupBeforeImport(db)).toBeNull();
    const { db: file } = openTestDb(path.join(dir, 'matryo.db'));
    const backups = path.join(dir, 'backups');
    fs.mkdirSync(backups);
    fs.writeFileSync(path.join(backups, 'mine.db'), 'keep');
    for (let i = 0; i < 6; i++) {
      fs.writeFileSync(path.join(backups, `pre-import-2020-01-0${i + 1}T00-00-00-000Z.db`), '');
    }
    const created = backupBeforeImport(file)!;
    const copy = new DatabaseSync(created, { readOnly: true });
    expect(copy.prepare('SELECT COUNT(*) AS n FROM entries').get()).toEqual({ n: 1 });
    copy.close();
    file.close();
    const left = fs.readdirSync(backups);
    expect(left).toHaveLength(6);
    expect(left).toContain('mine.db');
    expect(left).toContain(path.basename(created));
  });

  it('keeps search in sync after VACUUM renumbers rows', () => {
    const doomed = Array.from({ length: 20 }, (_, i) => card(`Filler ${i}`));
    const keep = card('Needle');
    for (const d of doomed) deleteEntry(db, me, d.id);
    db.exec('VACUUM');
    expect(searchEntries(db, me, 'Needle')[0].id).toBe(keep.id);
    updateEntry(db, me, keep.id, { title: 'Thread' });
    expect(searchEntries(db, me, 'Needle')).toEqual([]);
    expect(searchEntries(db, me, 'Thread')).toHaveLength(1);
    deleteEntry(db, me, keep.id);
    expect(searchEntries(db, me, 'Thread')).toEqual([]);
  });

  // Creating the entries takes most of the time, which is too long for the default on CI machines
  it('deletes and imports thousands of entries quickly', { timeout: 30_000 }, () => {
    const board = createEntry(db, me, columnId, { type: 'board', title: 'Big' });
    const inner = getBoardDetail(db, me, board.id).columns[0].id;
    for (let i = 0; i < 4000; i++) card(`Card ${i}`, inner, 'text '.repeat(50));
    const exported = exportWorkspace(db, me);
    let start = performance.now();
    importWorkspace(db, me, exported);
    expect(performance.now() - start).toBeLessThan(1500);
    start = performance.now();
    const trashId = deleteEntry(db, me, board.id);
    expect(performance.now() - start).toBeLessThan(1500);
    restoreFromTrash(db, me, trashId);
    expect(getBoardDetail(db, me, board.id).columns[0].entries).toHaveLength(4000);
  });
});
