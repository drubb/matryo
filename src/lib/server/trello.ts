import { m } from '#lib/paraglide/messages.js';
import type { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import type { z } from 'zod';
import type { TrelloBoardAnswer, TrelloBoardSummary, TrelloPage } from '#lib/types.js';
import { requireEntry, type Actor } from './access.js';
import { addAttachment, MAX_ATTACHMENTS, maxAttachmentBytes } from './attachments.js';
import { applyEntryUpdate } from './boards.js';
import { DomainError } from './errors.js';
import type { trelloFileSchema, trelloPageSchema } from './schemas.js';

/**
 * Reads boards and files with the token of a user. Trello is the only server this contacts: the
 * host is fixed, paths are built from checked IDs only, and redirects are refused. Tokens are
 * never stored, and must never end up in a log or an error.
 */
const API = 'https://api.trello.com/1';

/** Identifies this installation at Trello. An admin creates it there. It is not a secret. */
const META_API_KEY = 'trello_api_key';

/** Trello never sends more at once. */
export const PAGE_SIZE = 1000;
/** For one answer, so that a huge one cannot fill the memory. */
const MAX_JSON_BYTES = 64 * 1024 * 1024;
/** How long Trello may be silent. There is no limit for a whole file, since it can be large. */
const SILENCE_MS = 30_000;

type Json = Record<string, unknown>;

/** Replaced in tests, which must never contact Trello. */
export const transport = {
  fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init),
};

export function getTrelloApiKey(db: DatabaseSync): string | null {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(META_API_KEY) as
    { value: string } | undefined;
  return row?.value ?? null;
}

/** Without a key, only JSON files can be imported. Callers check that the user is an admin. */
export function setTrelloApiKey(db: DatabaseSync, key: string | null): void {
  if (key === null) {
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(META_API_KEY);
  } else {
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(META_API_KEY, key);
  }
}

/** What every request needs. */
export interface TrelloAccess {
  key: string;
  token: string;
}

export function trelloAccess(db: DatabaseSync, token: string): TrelloAccess {
  const key = getTrelloApiKey(db);
  if (!key) throw new DomainError(403, m.trello_needs_an_api_key());
  return { key, token };
}

const noAnswer = () => new DomainError(502, m.trello_did_not_answer());

/** Never uses 401, which would tell the browser that the user has to sign in to Matryo again. */
async function toError(res: Response): Promise<DomainError> {
  if (res.status === 429) return new DomainError(429, m.trello_gets_too_many_requests());
  if (res.status === 404) return new DomainError(404, m.trello_cannot_find_this());
  if (res.status === 401) {
    // Also the answer for what the owner of a valid token cannot see
    const text = await res.text().catch(() => '');
    return /invalid|expired/i.test(text)
      ? new DomainError(403, m.trello_does_not_accept_this_token())
      : new DomainError(404, m.trello_cannot_find_this());
  }
  return noAnswer();
}

interface Answer {
  size: number;
  chunks: AsyncGenerator<Uint8Array>;
  close: () => void;
}

async function open(path: string, { key, token }: TrelloAccess): Promise<Answer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SILENCE_MS);
  const close = () => {
    clearTimeout(timer);
    controller.abort();
  };
  let res: Response;
  try {
    res = await transport.fetch(`${API}${path}`, {
      headers: { Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` },
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch {
    close();
    throw noAnswer();
  }
  if (!res.ok) {
    const error = await toError(res);
    close();
    throw error;
  }
  async function* read(): AsyncGenerator<Uint8Array> {
    const reader = res.body?.getReader();
    try {
      while (reader) {
        const { done, value } = await reader.read().catch(() => {
          throw noAnswer();
        });
        if (done) return;
        timer.refresh();
        yield value;
      }
    } finally {
      close();
    }
  }
  return { size: Number(res.headers.get('content-length')) || 0, chunks: read(), close };
}

async function getJson(path: string, access: TrelloAccess): Promise<unknown> {
  const { chunks } = await open(path, access);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.byteLength;
    if (size > MAX_JSON_BYTES) throw new DomainError(413, m.this_trello_board_is_too_large());
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw noAnswer();
  }
}

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const records = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isRecord) : []);

export async function listTrelloBoards(access: TrelloAccess): Promise<TrelloBoardSummary[]> {
  const boards = records(
    await getJson('/members/me/boards?filter=open&fields=name,dateLastActivity', access),
  );
  return boards
    .toSorted((a, b) =>
      String(b.dateLastActivity ?? '').localeCompare(String(a.dateLastActivity ?? '')),
    )
    .map(({ id, name }) => ({ id: String(id), name: String(name) }));
}

/** Reads a board without its cards and comments, which come in pages. */
export async function readTrelloBoard(
  access: TrelloAccess,
  boardId: string,
): Promise<TrelloBoardAnswer> {
  const board = await getJson(
    `/boards/${boardId}?fields=name,desc&lists=all&list_fields=name,closed,pos` +
      `&labels=all&label_fields=name,color&labels_limit=1000`,
    access,
  );
  if (!isRecord(board)) throw noAnswer();
  return { board, maxFileBytes: maxAttachmentBytes(), maxFiles: MAX_ATTACHMENTS };
}

const PAGES = {
  cards:
    'cards?filter=all&fields=name,desc,closed,due,dueComplete,idLabels,idList,pos' +
    '&attachments=true&attachment_fields=name,fileName,url,bytes,isUpload&checklists=all',
  comments:
    'actions?filter=commentCard&fields=type,date,data&member=false&memberCreator_fields=fullName',
};

/**
 * Reads one page of cards or comments. The browser asks for the next one, since Trello can need
 * eight seconds for a page, and proxies stop requests that take too long. Pages start with the
 * newest items, but are sorted in another way. IDs of Trello begin with the time, so the smallest
 * one of a page is where the next one goes on.
 */
export async function readTrelloPage(
  access: TrelloAccess,
  { boardId, kind, before }: Omit<z.output<typeof trelloPageSchema>, 'token'>,
): Promise<TrelloPage> {
  const cursor = before ? `&before=${before}` : '';
  const path = `/boards/${boardId}/${PAGES[kind]}&limit=${PAGE_SIZE}${cursor}`;
  const items = records(await getJson(path, access));
  if (items.length < PAGE_SIZE) return { items, next: null };
  const next = items.map((item) => String(item.id)).reduce((a, b) => (a < b ? a : b));
  // Would be the same page again
  if (before && next >= before) throw noAnswer();
  return { items, next };
}

/**
 * Takes the link to a file out of the list that `import-files.ts` writes, and its heading together
 * with the last link. Returns null if there is no such link.
 */
export function removeFileLink(description: string, url: string): string | null {
  const lines = description.split('\n');
  const at = lines.findLastIndex((line) => line.startsWith('- [') && line.endsWith(`](<${url}>)`));
  if (at < 0) return null;
  const isLast = !lines[at - 1]?.startsWith('- ') && !lines[at + 1]?.startsWith('- ');
  if (!isLast || lines[at - 1] !== '' || !lines[at - 2]?.startsWith('### ')) {
    lines.splice(at, 1);
    return lines.join('\n');
  }
  const before = lines.slice(0, at - 2).join('\n');
  const after = lines.slice(at + 1).join('\n');
  return [before.trimEnd(), after.trimStart()].filter(Boolean).join('\n\n');
}

/**
 * Attaches a file from Trello to an imported entry and removes the link to it, both or neither.
 * The link shows what is still missing, so nothing happens without it. That makes it safe to ask
 * again after an answer got lost.
 */
export async function storeTrelloFile(
  db: DatabaseSync,
  actor: Actor,
  input: z.output<typeof trelloFileSchema>,
  dir?: string,
): Promise<{ stored: boolean }> {
  const { token, entryId, cardId, attachmentId, name, url } = input;
  const withoutLink = () => {
    const id = requireEntry(db, actor, entryId, 'editor');
    const { description } = db.prepare('SELECT description FROM entries WHERE id = ?').get(id) as {
      description: string;
    };
    return removeFileLink(description, url);
  };
  if (withoutLink() === null) return { stored: false };

  // Trello finds the file by its ID and ignores the name at the end
  const file = await open(
    `/cards/${cardId}/attachments/${attachmentId}/download/file`,
    trelloAccess(db, token),
  );
  try {
    const body = Readable.toWeb(
      Readable.from(file.chunks, { objectMode: false }),
    ) as Request['body'];
    await addAttachment(db, actor, entryId, { name, body, declaredSize: file.size }, dir, () => {
      const description = withoutLink();
      if (description === null) throw new DomainError(409, m.this_file_is_attached_already());
      applyEntryUpdate(db, actor, entryId, { description });
    });
    return { stored: true };
  } finally {
    file.close();
  }
}
