import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  addAttachment,
  cleanupAttachments,
  listAttachments,
  openAttachment,
  setAttachmentRemoved,
} from '../src/lib/server/attachments.js';
import {
  convertContainer,
  createEntry,
  deleteEntry,
  duplicateEntry,
  getBoardDetail,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { MAX_CONTENT_ENTRIES } from '../src/lib/server/content.js';
import {
  applyWorkspaceImport,
  exportWorkspace,
  filesInExport,
  importWorkspace,
  planImportedUploads,
  readZipExport,
  streamWorkspaceExport,
  streamZipExport,
  writeImportedFiles,
  writeImportedUploads,
} from '../src/lib/server/export.js';
import { createLabel, listLabels } from '../src/lib/server/labels.js';
import { setBoardMember } from '../src/lib/server/members.js';
import {
  createTemplateFromBoard,
  deleteTemplate,
  listTemplates,
  updateTemplate,
} from '../src/lib/server/templates.js';
import { emptyTrash } from '../src/lib/server/trash.js';
import { canReadUpload, registerUpload } from '../src/lib/server/upload-access.js';
import { collectReferencedUploads } from '../src/lib/server/uploads.js';
import { ZipReader } from '../src/lib/server/zip.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
let root: string;
let files: string;
let home: string;

const IMAGE = '77777777-7777-7777-7777-777777777777.png';
const columnsOf = (actor: Actor, boardId: string) => getBoardDetail(db, actor, boardId).columns;
const titles = (actor: Actor, boardId: string) =>
  columnsOf(actor, boardId).map((c) => c.entries.map((e) => e.title));

/** A board with a labeled card, an image, a file, and a nested collection with a link. */
async function createProject() {
  const boardId = createEntry(db, me, home, { type: 'board', title: 'Project' }).id;
  const [todo, , done] = columnsOf(me, boardId);
  registerUpload(db, IMAGE, me.id);
  const label = createLabel(db, me, { name: 'Urgent', color: 'red' });
  const cardId = createEntry(db, me, todo.id, { type: 'card', title: 'Checklist' }).id;
  updateEntry(db, me, cardId, {
    description: `- [x] one\n- [ ] two\n\n![](/api/uploads/${IMAGE})`,
    dueDate: '2030-01-01',
    labelIds: [label.id],
    assigneeIds: [me.id],
    isFavorite: true,
  });
  addComment(db, me, cardId, 'Only here');
  await addAttachment(
    db,
    me,
    cardId,
    { name: 'plan.txt', body: new Blob(['plan']).stream() },
    files,
  );
  const collectionId = createEntry(db, me, done.id, { type: 'collection', title: 'Reading' }).id;
  const [items] = columnsOf(me, collectionId);
  createEntry(db, me, items.id, { type: 'link', title: 'Site', url: 'https://example.com/' });
  const old = createEntry(db, me, todo.id, { type: 'card', title: 'Old' }).id;
  updateEntry(db, me, old, { archived: true });
  return { boardId, cardId, collectionId };
}

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-content-'));
  files = path.join(root, 'files');
  home = columnsOf(me, ROOT_BOARD_ID)[0].id;
});
afterEach(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('duplicates', () => {
  it('appear below the original, with everything inside', async () => {
    const { boardId } = await createProject();
    createEntry(db, me, home, { type: 'card', title: 'Last' });
    const copy = duplicateEntry(db, me, boardId);
    expect(titles(me, ROOT_BOARD_ID)[0]).toEqual(['Project', 'Project (copy)', 'Last']);
    expect(columnsOf(me, ROOT_BOARD_ID)[0].entries.map((e) => e.position)).toEqual([0, 1, 2]);
    // The archived card is missing
    expect(titles(me, copy.id)).toEqual([['Checklist'], [], ['Reading']]);
    const [[card], , [collection]] = columnsOf(me, copy.id).map((c) => c.entries);
    expect(titles(me, collection.id)).toEqual([['Site']]);
    expect(getEntry(db, me, card.id)).toMatchObject({
      dueDate: '2030-01-01',
      labelIds: [listLabels(db, me)[0].id],
      attachmentCount: 1,
      assignees: [],
      commentCount: 0,
      isFavorite: false,
      revision: 1,
    });
    expect(getEntry(db, me, card.id).description).toContain('- [x] one');
  });

  it('keep their files and images when the original is gone', async () => {
    const { boardId, cardId } = await createProject();
    const copy = duplicateEntry(db, me, cardId);
    updateEntry(db, me, cardId, { description: 'Changed' });
    setAttachmentRemoved(db, me, listAttachments(db, me, cardId)[0].id, true);
    deleteEntry(db, me, cardId);
    emptyTrash(db, me);
    db.exec("UPDATE attachments SET deleted_at = datetime('now', '-40 days') WHERE deleted_at");
    await cleanupAttachments(db, { dir: files, now: Date.now() + 2 * 24 * 60 * 60 * 1000 });
    const [file] = listAttachments(db, me, copy.id);
    expect(fs.readFileSync(openAttachment(db, me, file.id, files).path, 'utf8')).toBe('plan');
    setBoardMember(db, me, boardId, guest.id, 'viewer');
    expect(canReadUpload(db, guest, IMAGE)).toBe(true);
  });

  it('on a shared board belong to its owner, and need the right to change the board', async () => {
    const { boardId, cardId } = await createProject();
    setBoardMember(db, me, boardId, guest.id, 'viewer');
    expect(() => duplicateEntry(db, guest, cardId)).toThrow('only view');
    setBoardMember(db, me, boardId, guest.id, 'editor');
    const copy = duplicateEntry(db, guest, cardId);
    expect(copy.labelIds).toEqual([listLabels(db, me)[0].id]);
    expect(listLabels(db, guest)).toEqual([]);
    // The copy of the board itself would appear where the guest has no access
    expect(() => duplicateEntry(db, guest, boardId)).toThrow('Only its owner');
    expect(() => duplicateEntry(db, me, ROOT_BOARD_ID)).toThrow('Home');
  });

  it('have limits', () => {
    const long = createEntry(db, me, home, { type: 'card', title: 'x'.repeat(200) });
    expect(duplicateEntry(db, me, long.id).title).toBe(`${'x'.repeat(193)} (copy)`);
    updateEntry(db, me, long.id, { archived: true });
    expect(() => duplicateEntry(db, me, long.id)).toThrow('Restore this entry');
    const boardId = createEntry(db, me, home, { type: 'board', title: 'Large' }).id;
    const insert = db.prepare(
      "INSERT INTO entries (id, column_id, type, title, position) VALUES (?, ?, 'card', 'x', ?)",
    );
    const [column] = columnsOf(me, boardId);
    db.exec('BEGIN');
    for (let i = 0; i < MAX_CONTENT_ENTRIES; i++) insert.run(`large-${i}`, column.id, i);
    db.exec('COMMIT');
    expect(() => duplicateEntry(db, me, boardId)).toThrow('Only up to 2000');
    expect(titles(me, ROOT_BOARD_ID)[0]).toHaveLength(2);
  });
});

describe('templates with entries', () => {
  const save = (boardId: string, isShared = false) =>
    createTemplateFromBoard(db, me, boardId, { name: 'Project', includeEntries: true, isShared });
  const use = (actor: Actor, templateId: string, columnId?: string) =>
    createEntry(db, actor, columnId ?? columnsOf(actor, ROOT_BOARD_ID)[0].id, {
      type: 'board',
      title: 'New',
      templateId,
    }).id;

  it('work for people who cannot see the board they were made from', async () => {
    const { boardId } = await createProject();
    const template = save(boardId);
    expect(template).toMatchObject({ entryCount: 3, columns: ['To Do', 'In Progress', 'Done'] });
    expect(() => use(guest, template.id)).toThrow('Template not found');
    updateTemplate(db, me, template.id, { isShared: true });
    deleteEntry(db, me, boardId);
    emptyTrash(db, me);

    const created = use(guest, template.id);
    expect(titles(guest, created)).toEqual([['Checklist'], [], ['Reading']]);
    const [card] = columnsOf(guest, created)[0].entries;
    const entry = getEntry(db, guest, card.id);
    expect(entry.description).toBe(`- [ ] one\n- [ ] two\n\n![](/api/uploads/${IMAGE})`);
    expect(entry.dueDate).toBeNull();
    expect(listLabels(db, guest).map((l) => [l.name, l.color])).toEqual([['Urgent', 'red']]);
    expect(entry.labelIds).toEqual([listLabels(db, guest)[0].id]);
    expect(canReadUpload(db, guest, IMAGE)).toBe(true);
    expect(collectReferencedUploads(db)).toEqual(new Set([IMAGE]));
    const [file] = listAttachments(db, guest, card.id);
    expect(fs.readFileSync(openAttachment(db, guest, file.id, files).path, 'utf8')).toBe('plan');

    // Files stay for as long as the template needs them
    deleteEntry(db, guest, created);
    emptyTrash(db, guest);
    const later = { dir: files, now: Date.now() + 2 * 24 * 60 * 60 * 1000 };
    expect(await cleanupAttachments(db, later)).toMatchObject({ trashed: 0 });
    expect(collectReferencedUploads(db)).toEqual(new Set([IMAGE]));
    deleteTemplate(db, me, template.id);
    expect(await cleanupAttachments(db, later)).toMatchObject({ trashed: 1 });
  });

  it('do not reveal labels of the owner of a shared board', async () => {
    const { boardId } = await createProject();
    const template = save(boardId, true);
    const target = createEntry(db, me, home, { type: 'board', title: 'Shared' }).id;
    setBoardMember(db, me, target, guest.id, 'editor');
    const created = use(guest, template.id, columnsOf(guest, target)[0].id);
    expect(columnsOf(guest, created)[0].entries[0].labelIds).toEqual([]);
    expect(listLabels(db, guest)).toEqual([]);
  });

  it('only give their columns to a collection that becomes a board', async () => {
    const { boardId, collectionId } = await createProject();
    const template = save(boardId);
    convertContainer(db, me, collectionId, { targetType: 'board', templateId: template.id });
    expect(titles(me, collectionId)).toEqual([['Site'], [], []]);
  });

  it('are part of exports, with files only in ZIP files', async () => {
    const { boardId } = await createProject();
    save(boardId);
    deleteEntry(db, me, boardId);
    fs.writeFileSync(path.join(root, IMAGE), 'pixels');
    const { db: other, me: they } = openTestDb();

    let text = '';
    for await (const chunk of streamWorkspaceExport(db, me, root)) text += chunk;
    expect(text).not.toContain('plan.txt');
    expect(text).toContain(IMAGE);
    importWorkspace(other, they, JSON.parse(text));
    expect(listTemplates(other, they).map((t) => t.entryCount)).toEqual([0, 3]);

    const file = path.join(root, 'export.zip');
    for await (const chunk of streamZipExport(db, me, root)) fs.appendFileSync(file, chunk);
    const target = path.join(root, 'target');
    const zip = await ZipReader.open(file);
    const { data, images, folder } = await readZipExport(zip);
    const names = planImportedUploads(other, they, images, target);
    await writeImportedUploads(images, names, target);
    const added = await writeImportedFiles(
      zip,
      folder,
      filesInExport(data),
      path.join(target, 'files'),
    );
    applyWorkspaceImport(other, they, data, names, added);
    await zip.close();

    const template = listTemplates(other, they).at(-1)!;
    const [column] = getBoardDetail(other, they, ROOT_BOARD_ID).columns;
    const created = createEntry(other, they, column.id, {
      type: 'board',
      title: 'New',
      templateId: template.id,
    });
    const [card] = getBoardDetail(other, they, created.id).columns[0].entries;
    const [attached] = listAttachments(other, they, card.id);
    expect(attached).toMatchObject({ name: 'plan.txt', size: 4 });
    const stored = openAttachment(other, they, attached.id, path.join(target, 'files')).path;
    expect(fs.readFileSync(stored, 'utf8')).toBe('plan');
    expect(canReadUpload(other, they, IMAGE)).toBe(true);
  });

  it('cannot unlock files of other people through an import', async () => {
    const { boardId } = await createProject();
    save(boardId);
    const data = JSON.parse(JSON.stringify(exportWorkspace(db, me)));
    const stored = db.prepare('SELECT file FROM attachments').get() as { file: string };
    const template = data.templates.find((t: { content?: unknown }) => t.content);
    template.content[0].entries[0].attachments = [{ path: stored.file, name: 'x' }];
    importWorkspace(db, guest, data);
    const created = use(guest, listTemplates(db, guest).find((t) => t.entryCount > 0)!.id);
    const [card] = columnsOf(guest, created)[0].entries;
    expect(card.title).toBe('Checklist');
    expect(card.attachmentCount).toBe(0);
    expect(canReadUpload(db, guest, IMAGE)).toBe(false);

    template.content[0].entries[0].type = 'link';
    expect(() => importWorkspace(db, guest, data)).toThrow('Invalid export file');
  });
});
