import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTrelloBoard } from '../src/lib/import-files.js';
import type { Actor } from '../src/lib/server/access.js';
import { listAttachments, openAttachment } from '../src/lib/server/attachments.js';
import { createEntry, getBoardDetail, getEntry } from '../src/lib/server/boards.js';
import { importContent } from '../src/lib/server/import-content.js';
import {
  importSchema,
  trelloBoardSchema,
  trelloFileSchema,
  trelloKeySchema,
  trelloPageSchema,
} from '../src/lib/server/schemas.js';
import {
  getTrelloApiKey,
  listTrelloBoards,
  PAGE_SIZE,
  readTrelloBoard,
  readTrelloPage,
  removeFileLink,
  setTrelloApiKey,
  storeTrelloFile,
  trelloAccess,
  transport,
} from '../src/lib/server/trello.js';
import { readTrelloBoard as readWholeBoard } from '../src/lib/trello-board.js';
import { addUser, openTestDb } from './helpers.js';

const KEY = '0123456789abcdef0123456789abcdef';
const TOKEN = 'ATTAsecret-token-of-a-user_0123456789';
const id = (n: number) => n.toString(16).padStart(24, '0');
const ACCESS = { key: KEY, token: TOKEN };
const BOARD = id(1);
const LIST = id(2);
const CARD = id(3);
const urlOf = (file: number, name = 'plan.pdf') =>
  `https://trello.com/1/cards/${CARD}/attachments/${id(file)}/download/${name}`;
const upload = (file: number, extra: object = {}) => ({
  id: id(file),
  name: 'plan.pdf',
  fileName: 'plan.pdf',
  url: urlOf(file),
  bytes: 5,
  isUpload: true,
  ...extra,
});

let db: DatabaseSync;
let me: Actor;
let root: string;
let files: string;
/** Answers of the fake Trello. */
let answer: (url: URL) => Response;
let requests: Array<{ url: URL; init: RequestInit }>;

beforeEach(() => {
  ({ db, me } = openTestDb());
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-trello-'));
  files = path.join(root, 'files');
  setTrelloApiKey(db, KEY);
  requests = [];
  answer = () => new Response('hello');
  vi.spyOn(transport, 'fetch').mockImplementation(async (url, init) => {
    requests.push({ url: new URL(url), init });
    return answer(new URL(url));
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

/** Answers with one page, as Trello does: newest first by ID, but shuffled within the page. */
function pageOf(items: Array<{ id: string }>, url: URL): Response {
  const before = url.searchParams.get('before') ?? '~';
  const limit = Number(url.searchParams.get('limit'));
  const page = items
    .filter((i) => i.id < before)
    .toSorted((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, limit);
  return Response.json(page.toSorted((a, b) => (a.id.at(-1)! < b.id.at(-1)! ? 1 : -1)));
}

const status = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (err: { status?: number }) => err.status,
  );

describe('reading from Trello', () => {
  it('sends the token only in a header, only to Trello, and follows no redirects', async () => {
    answer = () => Response.json([{ id: BOARD, name: 'Garden' }]);
    expect(await listTrelloBoards(ACCESS)).toEqual([{ id: BOARD, name: 'Garden' }]);
    const [{ url, init }] = requests;
    expect(url.origin).toBe('https://api.trello.com');
    expect(url.href).not.toContain(TOKEN);
    expect(init.headers).toEqual({
      Authorization: `OAuth oauth_consumer_key="${KEY}", oauth_token="${TOKEN}"`,
    });
    expect(init.redirect).toBe('manual');

    answer = () => new Response(null, { status: 302, headers: { Location: 'http://10.0.0.1/' } });
    expect(await status(listTrelloBoards(ACCESS))).toBe(502);
    expect(requests).toHaveLength(2);
  });

  it('reads boards with more cards and comments than Trello sends at once', async () => {
    const count = PAGE_SIZE * 2 + 5;
    const cards = Array.from({ length: count }, (_, n) => ({
      id: id(n + 100),
      name: `Card ${n}`,
      idList: LIST,
      pos: n,
      checklists: n === 0 ? [{ idCard: id(100), name: 'Steps', pos: 1, checkItems: [] }] : [],
    }));
    // Ends exactly with a full page
    const comments = Array.from({ length: PAGE_SIZE }, (_, n) => ({
      id: id(n + 9000),
      type: 'commentCard',
      date: '2024-01-01T10:00:00.000Z',
      data: { text: `Comment ${n}`, card: { id: id(100) } },
    }));
    answer = (url) => {
      if (url.pathname.endsWith('/cards')) return pageOf(cards, url);
      if (url.pathname.endsWith('/actions')) return pageOf(comments, url);
      return Response.json({ name: 'Big', desc: '', lists: [{ id: LIST, name: 'L', pos: 1 }] });
    };
    const progress: object[] = [];
    // What the endpoints do with the requests of the browser
    const post = async (name: 'board' | 'page', body: object) =>
      JSON.parse(
        JSON.stringify(
          name === 'board'
            ? await readTrelloBoard(
                ACCESS,
                trelloBoardSchema.parse({ token: TOKEN, ...body }).boardId,
              )
            : await readTrelloPage(ACCESS, trelloPageSchema.parse({ token: TOKEN, ...body })),
        ),
      );
    const { payload } = await readWholeBoard(post, BOARD, (read) => progress.push(read));
    const [column] = payload.board.columns!;
    expect(column.entries).toHaveLength(count);
    expect(new Set(column.entries.map((e) => e.title)).size).toBe(count);
    expect(column.entries[0].comments).toHaveLength(PAGE_SIZE);
    expect(column.entries[0].description).toContain('### Steps');
    expect(progress.at(-1)).toEqual({ cards: count, comments: PAGE_SIZE });
    expect(requests).toHaveLength(1 + 3 + 2);
  });

  it('does not read the same page again and again', async () => {
    const page = Array.from({ length: PAGE_SIZE }, (_, n) => ({ id: id(n + 100) }));
    answer = () => Response.json(page);
    const read = (before: string | null) =>
      readTrelloPage(ACCESS, { boardId: BOARD, kind: 'cards', before });
    expect((await read(null)).next).toBe(id(100));
    expect(await status(read(id(100)))).toBe(502);
  });

  it('explains what went wrong, without the status that would sign the user out', async () => {
    const cases: Array<[number, string, number]> = [
      [401, 'invalid token', 403],
      [401, 'expired token', 403],
      [401, 'unauthorized permission requested', 404],
      [404, 'not found', 404],
      [429, 'Rate limit exceeded', 429],
      [500, 'oops', 502],
    ];
    for (const [code, body, expected] of cases) {
      answer = () => new Response(body, { status: code });
      expect(await status(readTrelloBoard(ACCESS, BOARD)), body).toBe(expected);
    }
    answer = () => new Response('<html>');
    expect(await status(listTrelloBoards(ACCESS))).toBe(502);
    vi.mocked(transport.fetch).mockRejectedValue(new Error(`failed with ${TOKEN}`));
    const error = await listTrelloBoards(ACCESS).catch((err: Error) => err);
    expect(`${(error as Error).message}${(error as Error).stack}`).not.toContain(TOKEN);
  });

  it('needs an API key from an admin', async () => {
    const parse = (key: unknown) => trelloKeySchema.safeParse({ key });
    expect(parse(` ${KEY}\n`).data).toEqual({ key: KEY });
    // The secret has 64 characters
    for (const bad of ['', KEY + KEY, 'x", oauth_token="', undefined]) {
      expect(parse(bad).success, String(bad)).toBe(false);
    }
    const next = KEY.replaceAll('0', 'f');
    setTrelloApiKey(db, next);
    expect(getTrelloApiKey(db)).toBe(next);
    setTrelloApiKey(db, parse(null).data!.key);
    expect(getTrelloApiKey(db)).toBeNull();
    expect(() => trelloAccess(db, TOKEN)).toThrow('no API key');
  });

  it('accepts only IDs and tokens that are safe in an address and a header', () => {
    const board = (boardId: string, token = TOKEN) =>
      trelloBoardSchema.safeParse({ token, boardId }).success;
    expect(board(BOARD)).toBe(true);
    expect(board(BOARD, ` ${TOKEN}\n`)).toBe(true);
    for (const bad of ['../members/me', `${BOARD}/..`, `${BOARD}?x=1`, `${BOARD}\n`, 'nC8QJJoZ']) {
      expect(board(bad), bad).toBe(false);
    }
    for (const bad of ['', 'short', `${TOKEN}", x="`, `${TOKEN}\r\nX: 1`]) {
      expect(board(BOARD, bad), bad).toBe(false);
    }
  });
});

describe('links to files', () => {
  const list = (...urls: string[]) => urls.map((u) => `- [a](<${u}>)`).join('\n');

  it('disappear one by one, and the heading with the last one', () => {
    const text = `Text\n\n### Attachments\n\n${list('https://a/1', 'https://a/2')}\n\nWas due`;
    const once = removeFileLink(text, 'https://a/1')!;
    expect(once).toBe(`Text\n\n### Attachments\n\n${list('https://a/2')}\n\nWas due`);
    expect(removeFileLink(once, 'https://a/2')).toBe('Text\n\nWas due');
    expect(removeFileLink(`### Attachments\n\n${list('https://a/1')}`, 'https://a/1')).toBe('');
    expect(removeFileLink(once, 'https://a/1')).toBeNull();
  });

  it('leave everything else in the text alone', () => {
    const own = `See [this](<https://a/1>)\n\n\n- [ ] Task`;
    expect(removeFileLink(own, 'https://a/1')).toBeNull();
    const text = `### Mine\n\nText\n${list('https://a/1')}`;
    expect(removeFileLink(text, 'https://a/1')).toBe('### Mine\n\nText');
  });
});

describe('files of a Trello board', () => {
  const board = (attachments: object[], desc = 'Text') => ({
    name: 'Garden',
    lists: [{ id: LIST, name: 'To do', pos: 1 }],
    cards: [{ id: CARD, name: 'Plan', desc, idList: LIST, pos: 1, attachments }],
  });
  const LIMITS = { maxFileBytes: 1024 * 1024, maxFiles: 2 };

  function load(attachments: object[]) {
    const parsed = parseTrelloBoard(board(attachments), LIMITS);
    const result = importContent(db, me, importSchema.parse(parsed.payload));
    const entryId = result.refs[CARD];
    const store = (n = 0, actor = me) => {
      const { cardId, attachmentId, name, url } = parsed.files[n];
      const input = { token: TOKEN, entryId, cardId, attachmentId, name, url };
      return storeTrelloFile(db, actor, trelloFileSchema.parse(input), files);
    };
    return { entryId, store, parsed, boardId: result.boardId };
  }
  const descriptionOf = (entryId: string) => getEntry(db, me, entryId).description;

  it('replace their links once they are stored', async () => {
    const web = { id: id(9), name: 'Site', url: 'https://example.com/', isUpload: false };
    const { entryId, store, boardId } = load([upload(5), web]);
    expect(getBoardDetail(db, me, boardId).columns[0].entries[0].id).toBe(entryId);
    expect(descriptionOf(entryId)).toContain(urlOf(5));

    expect(await store()).toEqual({ stored: true });
    expect(requests.map((r) => r.url.pathname)).toEqual([
      `/1/cards/${CARD}/attachments/${id(5)}/download/file`,
    ]);
    const [attachment] = listAttachments(db, me, entryId);
    expect(attachment).toMatchObject({ name: 'plan.pdf', size: 5 });
    expect(fs.readFileSync(openAttachment(db, me, attachment.id, files).path, 'utf8')).toBe(
      'hello',
    );
    expect(descriptionOf(entryId)).toBe(
      'Text\n\n### Attachments\n\n- [Site](<https://example.com/>)',
    );

    // The answer got lost, so the browser asks again
    expect(await store()).toEqual({ stored: false });
    expect(requests).toHaveLength(1);
    expect(listAttachments(db, me, entryId)).toHaveLength(1);
  });

  it('are stored once, even if two requests arrive together', async () => {
    const { entryId, store } = load([upload(5)]);
    const results = await Promise.allSettled([store(), store()]);
    expect(results.map((r) => r.status).toSorted()).toEqual(['fulfilled', 'rejected']);
    expect(listAttachments(db, me, entryId)).toHaveLength(1);
    expect(fs.readdirSync(files)).toHaveLength(1);
  });

  it('stay links if anything fails', async () => {
    const { entryId, store } = load([upload(5)]);
    const before = descriptionOf(entryId);
    vi.stubEnv('MATRYO_MAX_ATTACHMENT_MB', '1');
    const broken = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (controller.desiredSize === 1) controller.enqueue(new Uint8Array(10));
            controller.error(new Error('connection lost'));
          },
        }),
      );
    const tooLarge = () => new Response(new Uint8Array(1024 * 1024 + 1));
    const cases: Array<[() => Response, number]> = [
      [() => new Response('invalid token', { status: 401 }), 403],
      [() => new Response(null, { status: 302, headers: { Location: 'https://x.test/' } }), 502],
      [broken, 502],
      [tooLarge, 413],
      [() => new Response('x', { headers: { 'Content-Length': '99999999' } }), 413],
      [() => new Response(''), 400],
    ];
    for (const [response, expected] of cases) {
      answer = response;
      expect(await status(store())).toBe(expected);
      expect(descriptionOf(entryId)).toBe(before);
      expect(listAttachments(db, me, entryId)).toEqual([]);
      expect(fs.existsSync(files) ? fs.readdirSync(files) : []).toEqual([]);
    }
    vi.stubEnv('MATRYO_MAX_ATTACHMENT_MB', '0');
    expect(await status(store())).toBe(403);
    expect(descriptionOf(entryId)).toBe(before);
  });

  it('cannot be added to entries of other people', async () => {
    const { entryId, store } = load([upload(5)]);
    expect(await status(store(0, addUser(db, 'other')))).toBe(404);
    expect(requests).toEqual([]);
    expect(listAttachments(db, me, entryId)).toEqual([]);
  });

  it('are listed with the reason if Matryo cannot store them', () => {
    const read = (attachments: object[], limits = LIMITS, desc = '') => {
      const { files, leftOut } = parseTrelloBoard(board(attachments, desc), limits);
      return { problems: files.map((f) => f.problem), leftOut };
    };
    const all = [upload(5), upload(6, { bytes: 1024 * 1024 + 1 }), upload(7), upload(8)];
    expect(read(all)).toEqual({
      problems: [null, 'Files can have up to 1 MB', null, 'An entry can have up to 2 files'],
      leftOut: ['2 attached files, which became links to Trello'],
    });
    expect(read([upload(5)], { ...LIMITS, maxFileBytes: 0 }).problems).toEqual([
      'Attaching files is turned off on this server',
    ]);
    expect(read([upload(5)], LIMITS, 'word '.repeat(12_000)).problems).toEqual([
      'The text of this card is too long',
    ]);
    // The import of a JSON file has no token to load anything
    const json = parseTrelloBoard(board([upload(5)]));
    expect(json.files).toEqual([]);
    expect(json.leftOut).toHaveLength(1);
    expect(json.payload.board.columns![0].entries[0]).not.toHaveProperty('ref');
  });

  it('keep a name that says what kind of file they are', () => {
    const nameOf = (extra: object) =>
      parseTrelloBoard(board([upload(5, extra)]), LIMITS).files[0].name;
    expect(nameOf({ name: 'Plan for May' })).toBe('Plan for May.pdf');
    expect(nameOf({ name: 'Plan.PDF' })).toBe('Plan.PDF');
    expect(nameOf({ name: '', fileName: 'a.png' })).toBe('a.png');
    expect(nameOf({ name: 'README', fileName: 'README' })).toBe('README');
  });

  it('do nothing for entries without a link to them', async () => {
    const { board: home, columns } = getBoardDetail(db, me, 'root');
    expect(home.id).toBe('root');
    const entry = createEntry(db, me, columns[0].id, { type: 'card', title: 'Mine' });
    const input = trelloFileSchema.parse({
      token: TOKEN,
      entryId: entry.id,
      cardId: CARD,
      attachmentId: id(5),
      name: 'x',
      url: urlOf(5),
    });
    expect(await storeTrelloFile(db, me, input, files)).toEqual({ stored: false });
    expect(requests).toEqual([]);
  });
});
