import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createColumn,
  createEntry,
  deleteColumn,
  deleteEntry,
  getBoardDetail,
  getBoardTree,
  getEntry,
  listArchivedEntries,
  listFavorites,
  searchEntries,
  updateEntry,
} from '../src/lib/server/boards.js';
import { backupBeforeImport, openDatabase, ROOT_BOARD_ID } from '../src/lib/server/db.js';
import {
  exportWorkspace,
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
import { cleanupOrphanedUploads } from '../src/lib/server/uploads.js';
import { updateEntrySchema } from '../src/lib/types.js';

let db: DatabaseSync;
let columnId: string;
const card = (title: string, column = columnId, description = '') =>
  createEntry(db, column, { type: 'card', title, description });
const titles = (boardId = ROOT_BOARD_ID, index = 0) =>
  getBoardDetail(db, boardId).columns[index].entries.map((e) => e.title);

beforeEach(() => {
  db = openDatabase(':memory:');
  columnId = getBoardDetail(db, ROOT_BOARD_ID).columns[0].id;
});

describe('trash', () => {
  it('restores a nested board with its content, labels, and position', () => {
    card('A');
    const board = createEntry(db, columnId, { type: 'board', title: 'Project' });
    card('C');
    const inner = getBoardDetail(db, board.id).columns[1].id;
    const nested = card('Nested', inner, 'findme');
    const label = createLabel(db, { name: 'Urgent', color: 'red' });
    updateEntry(db, nested.id, { labelIds: [label.id], dueDate: '2027-01-31' });
    const before = getBoardDetail(db, board.id);

    const trashId = deleteEntry(db, board.id);
    expect(titles()).toEqual(['A', 'C']);
    expect(searchEntries(db, 'findme')).toEqual([]);
    expect(listTrash(db)).toMatchObject([
      { id: trashId, type: 'board', title: 'Project', location: 'Home › To Do', itemCount: 1 },
    ]);

    expect(restoreFromTrash(db, trashId)).toMatchObject({ id: board.id, boardId: ROOT_BOARD_ID });
    expect(titles()).toEqual(['A', 'Project', 'C']);
    expect(getBoardDetail(db, board.id)).toEqual(before);
    expect(searchEntries(db, 'findme')).toHaveLength(1);
    expect(listTrash(db)).toEqual([]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(() => restoreFromTrash(db, trashId)).toThrow(/no longer in the trash/);
  });

  it('restores columns in place', () => {
    card('Inside');
    const before = getBoardDetail(db, ROOT_BOARD_ID).columns.map((c) => c.title);
    const trashId = deleteColumn(db, columnId);
    expect(getBoardDetail(db, ROOT_BOARD_ID).columns).toHaveLength(before.length - 1);
    restoreFromTrash(db, trashId);
    expect(getBoardDetail(db, ROOT_BOARD_ID).columns.map((c) => c.title)).toEqual(before);
    expect(titles()).toEqual(['Inside']);
  });

  it('falls back to Home when the original place is gone', () => {
    const board = createEntry(db, columnId, { type: 'board', title: 'Gone' });
    const inner = getBoardDetail(db, board.id).columns[0].id;
    const orphan = card('Orphan', inner);
    const extra = createColumn(db, board.id, 'Extra');
    const cardTrash = deleteEntry(db, orphan.id);
    const columnTrash = deleteColumn(db, extra.id);
    deleteEntry(db, board.id);

    expect(restoreFromTrash(db, cardTrash).boardId).toBe(ROOT_BOARD_ID);
    expect(restoreFromTrash(db, columnTrash).boardId).toBe(ROOT_BOARD_ID);
    expect(titles()).toEqual(['Orphan']);
    expect(getBoardDetail(db, ROOT_BOARD_ID).columns.map((c) => c.title)).toContain('Extra');
  });

  it('empties and expires items', () => {
    deleteEntry(db, card('Old').id);
    db.prepare(`UPDATE trash SET deleted_at = datetime('now', '-31 days')`).run();
    deleteEntry(db, card('New').id);
    expect(purgeExpiredTrash(db)).toBe(1);
    expect(listTrash(db).map((t) => t.title)).toEqual(['New']);
    expect(emptyTrash(db)).toBe(1);
  });

  it('keeps images that only the trash refers to', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-trash-'));
    try {
      const name = '44444444-4444-4444-4444-444444444444.png';
      const file = path.join(dir, name);
      fs.writeFileSync(file, 'x');
      fs.utimesSync(file, 0, 0);
      card('Other');
      deleteEntry(db, card('Pic', columnId, `![p](/api/uploads/${name})`).id);
      expect((await cleanupOrphanedUploads(db, { dir })).trashed).toBe(0);
      emptyTrash(db);
      expect((await cleanupOrphanedUploads(db, { dir })).trashed).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('labels, due dates, archive, and revisions', () => {
  it('manages labels', () => {
    const urgent = createLabel(db, { name: 'Urgent', color: 'red' });
    const later = createLabel(db, { name: 'later', color: 'gray' });
    expect(() => createLabel(db, { name: 'URGENT', color: 'blue' })).toThrow(/already exists/);
    expect(() => updateLabel(db, later.id, { name: 'urgent' })).toThrow(/already exists/);
    expect(updateLabel(db, urgent.id, { name: 'URGENT' }).name).toBe('URGENT');

    const entry = card('X');
    updateEntry(db, entry.id, { labelIds: [urgent.id, later.id, urgent.id] });
    expect(getEntry(db, entry.id).labelIds.toSorted()).toEqual([urgent.id, later.id].toSorted());
    expect(() => updateEntry(db, entry.id, { labelIds: ['nope'] })).toThrow(/Label not found/);
    expect(listLabels(db).map((l) => [l.name, l.usageCount])).toEqual([
      ['later', 1],
      ['URGENT', 1],
    ]);
    deleteLabel(db, urgent.id);
    expect(getEntry(db, entry.id).labelIds).toEqual([later.id]);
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
    const board = createEntry(db, columnId, { type: 'board', title: 'Old project' });
    const nested = createEntry(db, getBoardDetail(db, board.id).columns[0].id, {
      type: 'board',
      title: 'Child',
    });
    card('C');
    updateEntry(db, nested.id, { isFavorite: true });
    expect(listFavorites(db)).toHaveLength(1);

    updateEntry(db, board.id, { archived: true });
    const detail = getBoardDetail(db, ROOT_BOARD_ID);
    expect(detail.columns[0].entries.map((e) => [e.title, e.position])).toEqual([
      ['A', 0],
      ['C', 1],
    ]);
    expect(detail.archivedCount).toBe(1);
    expect(getBoardTree(db)).toHaveLength(1);
    expect(getBoardTree(db)[0].columns[0].boards).toEqual([]);
    expect(listFavorites(db)).toEqual([]);
    expect(searchEntries(db, 'Child')[0].archived).toBe(true);
    expect(searchEntries(db, 'A').find((r) => r.id === a.id)?.archived).toBe(false);
    expect(listArchivedEntries(db, ROOT_BOARD_ID).map((e) => e.title)).toEqual(['Old project']);

    expect(() => updateEntry(db, board.id, { position: 0 })).toThrow(/archive/);
    updateEntry(db, board.id, { archived: false, position: 1 });
    expect(titles()).toEqual(['A', 'Old project', 'C']);
    expect(getBoardTree(db)[0].columns[0].boards[0].columns[0].boards[0].title).toBe('Child');
    expect(() => updateEntry(db, ROOT_BOARD_ID, { archived: true })).toThrow(/root board/);
  });

  it('rejects edits based on an outdated revision', () => {
    const entry = card('Draft');
    expect(updateEntry(db, entry.id, { isFavorite: true }).revision).toBe(1);
    expect(updateEntry(db, entry.id, { title: 'Draft' }).revision).toBe(1);
    expect(updateEntry(db, entry.id, { title: 'V2', expectedRevision: 1 }).revision).toBe(2);
    expect(() => updateEntry(db, entry.id, { title: 'V3', expectedRevision: 1 })).toThrow(
      /changed somewhere else/,
    );
    expect(getEntry(db, entry.id).title).toBe('V2');
  });

  it('refuses link data on other entries', () => {
    const entry = card('Plain');
    expect(() => updateEntry(db, entry.id, { url: 'https://example.com' })).toThrow(/Only links/);
    expect(updateEntry(db, entry.id, { title: 'Ok', url: null }).title).toBe('Ok');
  });

  it('shortens entries for board pages', () => {
    card('Long', columnId, `- [x] done\n- [ ] open\n\n${'word '.repeat(5000)}`);
    const entry = getBoardDetail(db, ROOT_BOARD_ID, { compact: true }).columns[0].entries[0];
    expect(entry.description).toBe('');
    expect(entry.summary).toMatchObject({ tasksTotal: 2, tasksDone: 1 });
    expect(JSON.stringify(entry).length).toBeLessThan(1500);
    expect(getEntry(db, entry.id).description.length).toBeGreaterThan(20000);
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
    const label = createLabel(db, { name: 'L', color: 'teal' });
    const missing = '66666666-6666-6666-6666-666666666666.png';
    const entry = card('Pic', columnId, `![p](/api/uploads/${name}) ![q](/api/uploads/${missing})`);
    updateEntry(db, entry.id, { labelIds: [label.id], dueDate: '2027-05-01', archived: true });

    let text = '';
    for await (const chunk of streamWorkspaceExport(db, uploads)) text += chunk;
    const data = parseWorkspaceExport(JSON.parse(text));
    expect(data.uploads.map((u) => u.name)).toEqual([name]);

    const target = path.join(dir, 'restored');
    expect(await writeImportedUploads(data.uploads, target)).toBe(1);
    expect(await writeImportedUploads(data.uploads, target)).toBe(0);
    expect([...fs.readFileSync(path.join(target, name))]).toEqual([1, 2, 3, 255]);

    const other = openDatabase(':memory:');
    importWorkspace(other, data);
    expect(getEntry(other, entry.id)).toEqual(getEntry(db, entry.id));
    expect(listLabels(other)).toEqual(listLabels(db));
    expect(() =>
      parseWorkspaceExport({ ...data, uploads: [{ name: '../../etc/passwd', data: '' }] }),
    ).toThrow(/Invalid export file/);
    expect(() =>
      parseWorkspaceExport({ ...data, entry_labels: [{ entry_id: entry.id, label_id: 'x' }] }),
    ).toThrow(/missing entry/);
  });

  it('imports exports made before labels existed', () => {
    const exported = JSON.parse(JSON.stringify(exportWorkspace(db))) as Record<string, unknown>;
    delete exported.labels;
    delete exported.entry_labels;
    for (const e of exported.entries as Array<Record<string, unknown>>) {
      delete e.due_date;
      delete e.archived_at;
      delete e.revision;
    }
    expect(importWorkspace(db, exported).entries).toBe(1);
  });

  it('snapshots the database before an import and keeps the newest five', () => {
    expect(backupBeforeImport(db)).toBeNull();
    const file = openDatabase(path.join(dir, 'matryo.db'));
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
    for (const d of doomed) deleteEntry(db, d.id);
    db.exec('VACUUM');
    expect(searchEntries(db, 'Needle')[0].id).toBe(keep.id);
    updateEntry(db, keep.id, { title: 'Thread' });
    expect(searchEntries(db, 'Needle')).toEqual([]);
    expect(searchEntries(db, 'Thread')).toHaveLength(1);
    deleteEntry(db, keep.id);
    expect(searchEntries(db, 'Thread')).toEqual([]);
  });

  it('deletes and imports thousands of entries quickly', () => {
    const board = createEntry(db, columnId, { type: 'board', title: 'Big' });
    const inner = getBoardDetail(db, board.id).columns[0].id;
    for (let i = 0; i < 4000; i++) card(`Card ${i}`, inner, 'text '.repeat(50));
    const exported = exportWorkspace(db);
    let start = performance.now();
    importWorkspace(db, exported);
    expect(performance.now() - start).toBeLessThan(1500);
    start = performance.now();
    const trashId = deleteEntry(db, board.id);
    expect(performance.now() - start).toBeLessThan(1500);
    restoreFromTrash(db, trashId);
    expect(getBoardDetail(db, board.id).columns[0].entries).toHaveLength(4000);
  });
});
