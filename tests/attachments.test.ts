import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../src/lib/server/access.js';
import {
  addAttachment,
  cleanFileName,
  cleanupAttachments,
  listAttachments,
  maxAttachmentBytes,
  openAttachment,
  setAttachmentRemoved,
} from '../src/lib/server/attachments.js';
import {
  createEntry,
  deleteEntry,
  getBoardDetail,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import {
  applyWorkspaceImport,
  filesInExport,
  planImportedUploads,
  readZipExport,
  streamZipExport,
  writeImportedFiles,
  writeImportedUploads,
} from '../src/lib/server/export.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { emptyTrash, restoreFromTrash } from '../src/lib/server/trash.js';
import { registerUpload } from '../src/lib/server/upload-access.js';
import { writeZip, ZipReader, type ZipItem } from '../src/lib/server/zip.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let root: string;
let files: string;
let columnId: string;

const DAY = 24 * 60 * 60 * 1000;
const body = (text: string | Buffer) => new Blob([new Uint8Array(Buffer.from(text))]).stream();
const card = (title = 'Card', column = columnId) =>
  createEntry(db, me, column, { type: 'card', title }).id;
const attach = (entryId: string, name = 'a.txt', content: string | Buffer = 'hello', actor = me) =>
  addAttachment(db, actor, entryId, { name, body: body(content) }, files);
const stored = () => fs.readdirSync(files).filter((f) => f !== 'trash');
const read = (id: string, actor = me) =>
  fs.readFileSync(openAttachment(db, actor, id, files).path, 'utf8');
const age = (file: string, days: number) => {
  const time = new Date(Date.now() - days * DAY);
  fs.utimesSync(file, time, time);
};

beforeEach(() => {
  ({ db, me } = openTestDb());
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-files-'));
  files = path.join(root, 'files');
  columnId = getBoardDetail(db, me, 'root').columns[0].id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('attached files', () => {
  it('belong to a card or link and count there', async () => {
    const id = card();
    const file = await attach(id, 'Report 2026.pdf', 'content');
    expect(file).toMatchObject({ name: 'Report 2026.pdf', size: 7 });
    expect(listAttachments(db, me, id)).toEqual([file]);
    expect(getEntry(db, me, id).attachmentCount).toBe(1);
    expect(read(file.id)).toBe('content');

    const board = createEntry(db, me, columnId, { type: 'board', title: 'B' }).id;
    await expect(attach(board)).rejects.toThrow('Only cards and links');
    await expect(attach(id, 'x', '')).rejects.toThrow('empty');
    expect(stored()).toHaveLength(1);
  });

  it('have a size limit that admins can change', async () => {
    const id = card();
    vi.stubEnv('MATRYO_MAX_ATTACHMENT_MB', '1');
    await attach(id, 'fits', Buffer.alloc(1024 * 1024));
    await expect(attach(id, 'large', Buffer.alloc(1024 * 1024 + 1))).rejects.toThrow('up to 1 MB');
    vi.stubEnv('MATRYO_MAX_ATTACHMENT_MB', '0');
    await expect(attach(id)).rejects.toThrow('turned off');
    // Nothing is left of the refused ones
    expect(stored()).toHaveLength(1);
    for (const [value, megabytes] of [
      ['', 25],
      ['10 MB', 25],
      ['-1', 25],
      ['100', 100],
      ['99999', 4000],
    ] as const) {
      expect(maxAttachmentBytes({ MATRYO_MAX_ATTACHMENT_MB: value })).toBe(megabytes * 1024 * 1024);
    }
  });

  it('get names that are safe to show and to save', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(cleanFileName('C:\\x\\"a".txt')).toBe('C__x__a_.txt');
    expect(cleanFileName('invoice\u202efdp.exe\n')).toBe('invoicefdp.exe');
    for (const empty of ['', ' ', '.', '..']) expect(cleanFileName(empty)).toBe('file');
    const long = cleanFileName(`${'ä'.repeat(300)}.xlsx`);
    expect(long).toHaveLength(200);
    expect(long).toMatch(/ä\.xlsx$/);
  });

  it('are only available to people who can see the entry', async () => {
    const guest = addUser(db, 'guest');
    const boardId = createEntry(db, me, columnId, { type: 'board', title: 'Shared' }).id;
    const inner = getBoardDetail(db, me, boardId).columns[0].id;
    const id = card('Inside', inner);
    const file = await attach(id);
    expect(() => read(file.id, guest)).toThrow('File not found');
    setBoardMember(db, me, boardId, guest.id, 'viewer');
    expect(read(file.id, guest)).toBe('hello');
    expect(() => setAttachmentRemoved(db, guest, file.id, true)).toThrow('only view');
    await expect(attach(id, 'x', 'x', guest)).rejects.toThrow('only view');
    updateEntry(db, me, id, { columnId });
    expect(() => read(file.id, guest)).toThrow('File not found');
  });

  it('can be put back after removing them, and are deleted later', async () => {
    const id = card();
    const file = await attach(id);
    setAttachmentRemoved(db, me, file.id, true);
    expect(listAttachments(db, me, id)).toEqual([]);
    expect(getEntry(db, me, id).attachmentCount).toBe(0);
    expect(() => read(file.id)).toThrow('File not found');
    setAttachmentRemoved(db, me, file.id, false);
    expect(read(file.id)).toBe('hello');

    setAttachmentRemoved(db, me, file.id, true);
    for (const name of stored()) age(path.join(files, name), 40);
    expect(await cleanupAttachments(db, { dir: files })).toMatchObject({ trashed: 0 });
    db.exec("UPDATE attachments SET deleted_at = datetime('now', '-31 days')");
    expect(await cleanupAttachments(db, { dir: files })).toMatchObject({ trashed: 1 });
    expect(stored()).toEqual([]);
    const later = { dir: files, now: Date.now() + 31 * DAY };
    expect(await cleanupAttachments(db, later)).toMatchObject({ deleted: 1 });
    expect(fs.readdirSync(path.join(files, 'trash'))).toEqual([]);
  });

  it('come back from the trash with their entry', async () => {
    const id = card();
    const file = await attach(id);
    const trashId = deleteEntry(db, me, id);
    for (const name of stored()) age(path.join(files, name), 40);
    expect(await cleanupAttachments(db, { dir: files })).toMatchObject({ trashed: 0 });
    restoreFromTrash(db, me, trashId);
    expect(listAttachments(db, me, id)).toEqual([file]);
    expect(read(file.id)).toBe('hello');

    // Files return as well if the database comes from a backup
    const backup = db.prepare('SELECT * FROM attachments').get() as Record<string, string>;
    deleteEntry(db, me, id);
    emptyTrash(db, me);
    await cleanupAttachments(db, { dir: files });
    expect(stored()).toEqual([]);
    const other = card('Restored');
    db.prepare(
      'INSERT INTO attachments (id, entry_id, file, name, size) VALUES (?, ?, ?, ?, ?)',
    ).run(backup.id, other, backup.file, backup.name, backup.size);
    expect(await cleanupAttachments(db, { dir: files })).toMatchObject({ restored: 1 });
    expect(read(file.id)).toBe('hello');
  });

  it('leave no half of an upload behind', async () => {
    const id = card();
    const broken = new ReadableStream({
      start: (c) => c.enqueue(new Uint8Array(10)),
      pull: (c) => c.error(Object.assign(new Error('gone'), { code: 'ECONNRESET' })),
    });
    await expect(addAttachment(db, me, id, { name: 'x', body: broken }, files)).rejects.toThrow(
      'interrupted',
    );
    expect(stored()).toEqual([]);
    fs.writeFileSync(path.join(files, 'old.part'), 'x');
    age(path.join(files, 'old.part'), 2);
    await cleanupAttachments(db, { dir: files });
    expect(stored()).toEqual([]);
  });
});

async function zipTo(file: string, chunks: AsyncIterable<Buffer>): Promise<string> {
  const target = path.join(root, file);
  for await (const chunk of chunks) fs.appendFileSync(target, chunk);
  return target;
}

describe('export as a ZIP file', () => {
  const image = '77777777-7777-7777-7777-777777777777.png';

  async function importFrom(file: string, target: DatabaseSync, actor: Actor, dir: string) {
    const zip = await ZipReader.open(file);
    try {
      const { data, images, folder } = await readZipExport(zip);
      const names = planImportedUploads(target, actor, images, dir);
      await writeImportedUploads(images, names, dir);
      const added = await writeImportedFiles(
        zip,
        folder,
        filesInExport(data),
        path.join(dir, 'files'),
      );
      return applyWorkspaceImport(target, actor, data, names, added);
    } finally {
      await zip.close();
    }
  }

  it('brings images and attached files to another server', async () => {
    fs.writeFileSync(path.join(root, image), 'pixels');
    registerUpload(db, image, me.id);
    const first = card('First');
    updateEntry(db, me, first, { description: `![](/api/uploads/${image})` });
    await attach(first, 'Übersicht.txt', 'one');
    await attach(first, 'Übersicht.txt', 'two');
    const gone = await attach(first, 'gone.txt');
    setAttachmentRemoved(db, me, gone.id, true);
    // Copies of an entry share a file
    const second = card('Second');
    db.exec(`INSERT INTO attachments (id, entry_id, file, name, size)
      SELECT 'copy', '${second}', file, 'renamed.txt', size FROM attachments LIMIT 1`);

    const file = await zipTo('export.zip', streamZipExport(db, me, root));
    const { db: other, me: they } = openTestDb();
    const target = path.join(root, 'other');
    await importFrom(file, other, they, target);
    expect(fs.readFileSync(path.join(target, image), 'utf8')).toBe('pixels');
    const contentOf = (entryId: string) =>
      listAttachments(other, they, entryId).map((a) => [
        a.name,
        a.size,
        fs.readFileSync(openAttachment(other, they, a.id, path.join(target, 'files')).path, 'utf8'),
      ]);
    expect(contentOf(first)).toEqual([
      ['Übersicht.txt', 3, 'one'],
      ['Übersicht.txt', 3, 'two'],
    ]);
    expect(contentOf(second)).toEqual([['renamed.txt', 3, 'one']]);
    expect(fs.readdirSync(path.join(target, 'files'))).toHaveLength(2);
  });

  it('refuses files that do not fit this server, or are not an export', async () => {
    await attach(card(), 'large.bin', Buffer.alloc(2 * 1024 * 1024));
    const file = await zipTo('export.zip', streamZipExport(db, me, root));
    vi.stubEnv('MATRYO_MAX_ATTACHMENT_MB', '1');
    await expect(importFrom(file, db, me, root)).rejects.toThrow('"large.bin" is larger');
    fs.truncateSync(file, 1000);
    await expect(importFrom(file, db, me, root)).rejects.toThrow('not a valid ZIP file');
    const other = await zipTo('other.zip', writeZip([{ name: 'a', content: Buffer.from('a') }]));
    await expect(importFrom(other, db, me, root)).rejects.toThrow('not an export of Matryo');
  });
});

describe('ZIP files', () => {
  const items = (): ZipItem[] => {
    const large = path.join(root, 'large');
    fs.writeFileSync(large, Buffer.alloc(300_000, 'matryo'));
    return [
      { name: 'data.json', content: Buffer.from('{"a":1}'.repeat(1000)) },
      { name: 'files/ä b/ü.txt', content: { path: large } },
      { name: 'empty', content: Buffer.alloc(0) },
    ];
  };

  it.each([undefined, 1])('survive a round trip (large offsets from %s)', async (zip64From) => {
    const file = await zipTo('a.zip', writeZip(items(), zip64From));
    const zip = await ZipReader.open(file);
    for (const { name, content } of items()) {
      const expected = Buffer.isBuffer(content) ? content : fs.readFileSync(content.path);
      expect((await zip.read(name, 1e6)).equals(expected), name).toBe(true);
    }
    expect(zip.names).toHaveLength(3);
    await expect(zip.read('files/ä b/ü.txt', 1000)).rejects.toThrow('too large');
    await zip.close();
    // Other programs have to agree
    const script = `import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None
print(','.join(str(i.file_size) for i in z.infolist()), z.namelist()[1])`;
    let output: string;
    try {
      output = execFileSync('python3', ['-I', '-c', script, file], { encoding: 'utf8' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    expect(output.trim()).toBe('7000,300000,0 files/ä b/ü.txt');
  });

  it('are refused if they are damaged', async () => {
    const file = await zipTo('a.zip', writeZip(items()));
    const bytes = fs.readFileSync(file);
    bytes[bytes.indexOf('matryomatryo') + 50] ^= 1;
    fs.writeFileSync(file, bytes);
    const zip = await ZipReader.open(file);
    const target = path.join(root, 'target');
    await expect(zip.extract('files/ä b/ü.txt', target, 1e6)).rejects.toThrow('is damaged');
    expect(fs.existsSync(target)).toBe(false);
    await expect(zip.read('nothing', 1)).rejects.toThrow('missing');
    await zip.close();
  });
});
