import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { ActivityKind, Attachment, EntryType } from '#lib/types.js';
import { requireEntry, type Actor } from './access.js';
import { logActivity } from './activity.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { notifyEntry } from './events.js';
import { isPayloadTooLargeError } from './http.js';
import { getUploadsDir } from './uploads.js';

const MB = 1024 * 1024;
const DEFAULT_MAX_MB = 25;
/** ZIP files can only hold larger ones with an extension that this is not worth. */
const HIGHEST_MAX_MB = 4000;
const MAX_NAME_LENGTH = 200;
export const MAX_ATTACHMENTS = 100;
/** Codes of errors that mean that the browser went away. */
const INTERRUPTED = new Set(['ABORT_ERR', 'ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE']);
/** Removed files can be put back for this long. */
const REMOVED_RETENTION = '-30 days';

const DAY_MS = 24 * 60 * 60 * 1000;
const FILE_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PARTIAL_RE = /\.part$/;
const TRASHED_RE = /^(\d+)__(.+)$/;

/** Inside `uploads/`, so that backups contain the files. */
export const getFilesDir = (): string => path.join(getUploadsDir(), 'files');

/** Largest size of a file in bytes. With 0, nobody can attach anything. */
export function maxAttachmentBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MATRYO_MAX_ATTACHMENT_MB?.trim();
  if (!raw) return DEFAULT_MAX_MB * MB;
  const megabytes = Number(raw);
  if (!Number.isInteger(megabytes) || megabytes < 0) return DEFAULT_MAX_MB * MB;
  return Math.min(megabytes, HIGHEST_MAX_MB) * MB;
}

/**
 * Makes a file name safe to show and to save. Characters that change the direction of text could
 * hide what kind of file it is.
 */
export function cleanFileName(raw: string): string {
  const name = raw
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .trim();
  if (/^\.*$/.test(name)) return 'file';
  if (name.length <= MAX_NAME_LENGTH) return name;
  const { ext } = path.parse(name);
  const kept = ext.length <= 20 ? ext : '';
  // Does not leave half of an emoji behind
  return name.slice(0, MAX_NAME_LENGTH - kept.length).replace(/[\ud800-\udbff]$/, '') + kept;
}

interface AttachmentRow {
  id: string;
  entry_id: string;
  file: string;
  name: string;
  size: number;
  created_at: string;
  deleted_at: string | null;
}

const mapAttachment = (row: AttachmentRow): Attachment => ({
  id: row.id,
  name: row.name,
  size: Number(row.size),
  createdAt: row.created_at,
});

export function listAttachments(db: DatabaseSync, actor: Actor, apiEntryId: string): Attachment[] {
  return readAttachments(db, requireEntry(db, actor, apiEntryId, 'viewer'));
}

/** Lists the files of an entry. Callers check access. */
export function readAttachments(db: DatabaseSync, entryId: string): Attachment[] {
  const rows = db
    .prepare(
      `SELECT * FROM attachments WHERE entry_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(entryId) as unknown as AttachmentRow[];
  return rows.map(mapAttachment);
}

interface Target {
  id: string;
  type: EntryType;
  title: string;
  boardId: string;
}

/** Checks whether the user can attach something to an entry. */
function requireTarget(db: DatabaseSync, actor: Actor, apiEntryId: string): Target {
  const id = requireEntry(db, actor, apiEntryId, 'editor');
  const entry = db
    .prepare(
      `SELECT e.type, e.title, c.board_id AS boardId,
         (SELECT COUNT(*) FROM attachments a
          WHERE a.entry_id = e.id AND a.deleted_at IS NULL) AS count
       FROM entries e LEFT JOIN columns c ON c.id = e.column_id WHERE e.id = ?`,
    )
    .get(id) as Omit<Target, 'id'> & { count: number };
  if (entry.type !== 'card' && entry.type !== 'link') {
    throw new DomainError(400, m.only_cards_and_links_can_have_files());
  }
  if (entry.count >= MAX_ATTACHMENTS) {
    throw new DomainError(400, m.an_entry_can_have_up_to_files({ max: MAX_ATTACHMENTS }));
  }
  return { id, type: entry.type, title: entry.title, boardId: entry.boardId };
}

function announce(db: DatabaseSync, actor: Actor, target: Target, kind: ActivityKind): void {
  logActivity(db, actor, target.boardId, kind, target);
  notifyEntry(db, target.id, { details: true, sidebar: false });
}

const tooLarge = (maxBytes: number) =>
  new DomainError(413, m.files_can_have_up_to_size({ size: Math.floor(maxBytes / MB) }));

/** Writes a request body to a new file without keeping it in memory. */
export async function receiveFile(
  body: Request['body'],
  target: string,
  maxBytes: number,
  onTooLarge: () => Error = () => tooLarge(maxBytes),
): Promise<number> {
  if (!body) throw new DomainError(400, m.the_file_is_empty());
  await fs.mkdir(path.dirname(target), { recursive: true });
  let size = 0;
  // Opened first, or the file could appear after a failed upload was cleaned up
  const handle = await fs.open(target, 'wx');
  try {
    await pipeline(
      // The types of the browser and of Node.js for the same thing do not match
      Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]),
      async function* (chunks: AsyncIterable<Uint8Array>) {
        for await (const chunk of chunks) {
          size += chunk.byteLength;
          if (size > maxBytes) throw onTooLarge();
          yield chunk;
        }
      },
      handle.createWriteStream(),
    );
    if (size === 0) throw new DomainError(400, m.the_file_is_empty());
  } catch (err) {
    await handle.close();
    await fs.rm(target, { force: true });
    if (isPayloadTooLargeError(err) && !(err instanceof DomainError)) {
      throw new DomainError(413, m.this_file_is_larger_than_the_body());
    }
    if (INTERRUPTED.has((err as NodeJS.ErrnoException).code ?? '')) {
      throw new DomainError(400, m.the_upload_was_interrupted());
    }
    throw err;
  }
  return size;
}

/**
 * Stores a file and attaches it to a card or link. `onStored` makes further changes in the same
 * transaction, and nothing is attached if it throws.
 */
export async function addAttachment(
  db: DatabaseSync,
  actor: Actor,
  apiEntryId: string,
  file: { name: string; body: Request['body']; declaredSize?: number },
  dir = getFilesDir(),
  onStored?: () => void,
): Promise<Attachment> {
  requireTarget(db, actor, apiEntryId);
  const maxBytes = maxAttachmentBytes();
  if (maxBytes === 0) throw new DomainError(403, m.attaching_files_is_turned_off());
  if ((file.declaredSize ?? 0) > maxBytes) throw tooLarge(maxBytes);

  const fileId = crypto.randomUUID();
  const partial = path.join(dir, `${fileId}.part`);
  const size = await receiveFile(file.body, partial, maxBytes);
  try {
    await fs.rename(partial, path.join(dir, fileId));
    return withTransaction(db, () => {
      // Access may have ended while the file was on its way
      const target = requireTarget(db, actor, apiEntryId);
      const id = crypto.randomUUID();
      db.prepare(
        'INSERT INTO attachments (id, entry_id, file, name, size) VALUES (?, ?, ?, ?, ?)',
      ).run(id, target.id, fileId, cleanFileName(file.name), size);
      announce(db, actor, target, 'attached');
      onStored?.();
      return mapAttachment(readAttachment(db, id)!);
    });
  } catch (err) {
    await fs.rm(path.join(dir, fileId), { force: true });
    await fs.rm(partial, { force: true });
    throw err;
  }
}

function readAttachment(db: DatabaseSync, id: string): AttachmentRow | undefined {
  return db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as unknown as
    AttachmentRow | undefined;
}

/** Finds a file and the entry it belongs to. Callers check access to the entry. */
export function findAttachment(
  db: DatabaseSync,
  id: string,
  dir = getFilesDir(),
): { entryId: string; name: string; path: string } | null {
  const row = readAttachment(db, id);
  if (!row || row.deleted_at) return null;
  return { entryId: row.entry_id, name: row.name, path: path.join(dir, row.file) };
}

/** Finds a file for somebody who can see the entry. The path is one on the disk of the server. */
export function openAttachment(
  db: DatabaseSync,
  actor: Actor,
  id: string,
  dir = getFilesDir(),
): { name: string; path: string } {
  const file = findAttachment(db, id, dir);
  if (!file) throw new DomainError(404, m.file_not_found());
  requireEntry(db, actor, file.entryId, 'viewer', m.file_not_found());
  return { name: file.name, path: file.path };
}

/** Removes a file from its entry, or puts it back. */
export function setAttachmentRemoved(
  db: DatabaseSync,
  actor: Actor,
  id: string,
  removed: boolean,
): Attachment {
  return withTransaction(db, () => {
    const row = readAttachment(db, id);
    if (!row) throw new DomainError(404, m.file_not_found());
    const entryId = requireEntry(db, actor, row.entry_id, 'editor', m.file_not_found());
    if (removed !== (row.deleted_at !== null)) {
      const entry = db
        .prepare(
          `SELECT e.type, e.title, c.board_id AS boardId
           FROM entries e JOIN columns c ON c.id = e.column_id WHERE e.id = ?`,
        )
        .get(entryId) as Omit<Target, 'id'>;
      if (!removed) requireTarget(db, actor, entryId);
      db.prepare(
        `UPDATE attachments SET deleted_at = ${removed ? "datetime('now')" : 'NULL'} WHERE id = ?`,
      ).run(id);
      announce(db, actor, { id: entryId, ...entry }, removed ? 'detached' : 'attached');
    }
    return mapAttachment(row);
  });
}

/** Adds files that were in the trash together with their entries. */
export function restoreAttachments(
  db: DatabaseSync,
  rows: Array<Record<string, SQLInputValue>>,
): void {
  const insert = db.prepare(
    'INSERT INTO attachments (id, entry_id, file, name, size, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const a of rows) insert.run(a.id, a.entry_id, a.file, a.name, a.size, a.created_at);
}

/** Lists the files that entries of all users have, including removed ones, and those in the trash and in templates. */
function referencedFiles(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare(
      `SELECT file FROM attachments
       UNION
       SELECT json_extract(a.value, '$.file') FROM trash t, json_each(t.payload_json, '$.attachments') a
       UNION
       SELECT f.value FROM template_contents c, json_tree(c.columns_json) f WHERE f.key = 'file'`,
    )
    .all() as Array<{ file: string }>;
  return new Set(rows.map((r) => r.file));
}

/**
 * Moves files that nothing uses anymore to `files/trash/`, and deletes them from there after 30
 * days. Files come back on their own if they are needed again, such as after restoring a backup.
 */
export async function cleanupAttachments(
  db: DatabaseSync,
  { dir = getFilesDir(), now = Date.now() }: { dir?: string; now?: number } = {},
): Promise<{ restored: number; trashed: number; deleted: number }> {
  db.prepare(`DELETE FROM attachments WHERE deleted_at <= datetime('now', ?)`).run(
    REMOVED_RETENTION,
  );
  const result = { restored: 0, trashed: 0, deleted: 0 };
  const trashDir = path.join(dir, 'trash');
  const list = (folder: string) => fs.readdir(folder).catch(() => [] as string[]);
  const referenced = referencedFiles(db);

  for (const item of await list(trashDir)) {
    const match = TRASHED_RE.exec(item);
    if (!match) continue;
    const [, trashedAt, file] = match;
    const source = path.join(trashDir, item);
    try {
      if (referenced.has(file)) {
        await fs.rename(source, path.join(dir, file));
        result.restored++;
      } else if (now - Number(trashedAt) >= 30 * DAY_MS) {
        await fs.unlink(source);
        result.deleted++;
      }
    } catch {
      // Tried again the next time
    }
  }

  for (const item of await list(dir)) {
    const isPartial = PARTIAL_RE.test(item);
    if (!isPartial && (!FILE_ID_RE.test(item) || referenced.has(item))) continue;
    const source = path.join(dir, item);
    try {
      // New files are not part of an entry until they have been received completely
      if (now - (await fs.stat(source)).mtimeMs < DAY_MS) continue;
      if (isPartial) {
        await fs.unlink(source);
      } else {
        await fs.mkdir(trashDir, { recursive: true });
        await fs.rename(source, path.join(trashDir, `${now}__${item}`));
        result.trashed++;
      }
    } catch {
      // Tried again the next time
    }
  }
  return result;
}
