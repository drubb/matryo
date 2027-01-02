import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, getBoardDetail, getEntry, updateEntry } from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { createLabel } from '../src/lib/server/labels.js';
import { handleMcpMessage } from '../src/lib/server/mcp.js';
import { MCP_TOOLS } from '../src/lib/server/mcp-tools.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { revokePublicLink, setPublicLink } from '../src/lib/server/public-links.js';
import type { CreateEntryPayload } from '../src/lib/types.js';
import { addUser, openTestDb } from './helpers.js';

vi.mock('../src/lib/server/link-preview.js', async (original) => ({
  ...(await original<object>()),
  fetchLinkPreview: vi.fn(async (url: string) => {
    if (url.includes('broken')) throw new Error('unreachable');
    return { url, title: 'From page', description: 'Page text', siteName: 'Example' };
  }),
}));

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
let shared: string;
let card: string;

const columnOf = (actor: Actor, boardId: string, index = 0) =>
  getBoardDetail(db, actor, boardId).columns[index].id;
const add = (actor: Actor, boardId: string, input: Partial<CreateEntryPayload>) =>
  createEntry(db, actor, columnOf(actor, boardId), { type: 'card', title: 'Card', ...input }).id;

const MODERN = '2026-07-28';
const meta = (version = MODERN) => ({
  _meta: {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientCapabilities': {},
  },
});

async function send(
  body: unknown,
  headers: Record<string, string> = {},
  { actor = me, canWrite = true } = {},
) {
  const res = await handleMcpMessage(
    { db, actor, origin: 'https://matryo.example' },
    canWrite,
    new Headers(headers),
    typeof body === 'string'
      ? body
      : JSON.stringify({ jsonrpc: '2.0', id: 1, ...(body as object) }),
  );
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** Sends a request the way clients of the current version do. */
const modern = (method: string, params: object = {}, headers = {}, options = {}) =>
  send(
    { method, params: { ...params, ...meta() } },
    { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...headers },
    options,
  );

/** Calls a tool and returns what it says, as data or as the text of an error. */
async function call(name: string, input: object = {}, actor = me, canWrite = true) {
  const { body } = await modern(
    'tools/call',
    { name, arguments: input },
    { 'mcp-name': name },
    { actor, canWrite },
  );
  if (body.error) return { error: body.error.message };
  const { text } = body.result.content[0];
  return body.result.isError ? { error: text } : JSON.parse(text);
}

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  const outer = add(me, ROOT_BOARD_ID, { type: 'board', title: 'Outer' });
  shared = add(me, outer, { type: 'board', title: 'Shared' });
  setBoardMember(db, me, shared, guest.id, 'editor');
  card = add(me, shared, {
    title: 'Invoice',
    description: '- [x] a\n- [ ] b\n\n' + 'x'.repeat(500),
  });
});

describe('MCP messages', () => {
  it('are answered for the current version without a handshake', async () => {
    const discovery = await modern('server/discover');
    expect(discovery).toMatchObject({
      status: 200,
      body: {
        jsonrpc: '2.0',
        id: 1,
        result: {
          resultType: 'complete',
          supportedVersions: [MODERN, '2025-11-25', '2025-06-18'],
          capabilities: { tools: {} },
          cacheScope: 'private',
        },
      },
    });
    const { result } = (await modern('tools/list')).body;
    expect(result).toMatchObject({ resultType: 'complete', cacheScope: 'private' });
    expect(result.tools).toHaveLength(MCP_TOOLS.length);
    for (const tool of result.tools) expect(tool.inputSchema.type, tool.name).toBe('object');
    expect(await modern('ping')).toMatchObject({ status: 404, body: { error: { code: -32601 } } });
    expect(await modern('initialize')).toMatchObject({ status: 404 });
  });

  it('are refused if headers and body disagree', async () => {
    const mismatch = { status: 400, body: { id: 1, error: { code: -32020 } } };
    expect(await modern('tools/list', {}, { 'mcp-method': 'tools/call' })).toMatchObject(mismatch);
    expect(await modern('tools/list', {}, { 'mcp-protocol-version': '2025-11-25' })).toMatchObject(
      mismatch,
    );
    const listBoards = { name: 'list_boards' };
    expect(await modern('tools/call', listBoards)).toMatchObject(mismatch);
    expect(await modern('tools/call', listBoards, { 'mcp-name': 'search' })).toMatchObject(
      mismatch,
    );
    const encoded = `=?base64?${Buffer.from('list_boards').toString('base64')}?=`;
    expect((await modern('tools/call', listBoards, { 'mcp-name': encoded })).status).toBe(200);
  });

  it('say which versions are supported', async () => {
    const unsupported = {
      status: 400,
      body: { error: { code: -32022, data: { supported: [MODERN, '2025-11-25', '2025-06-18'] } } },
    };
    const headers = { 'mcp-protocol-version': '2099-01-01', 'mcp-method': 'tools/list' };
    const params = meta('2099-01-01');
    expect(await send({ method: 'tools/list', params }, headers)).toMatchObject(unsupported);
    expect(await send({ method: 'tools/list' }, headers)).toMatchObject(unsupported);
    // The current version needs its version and capabilities in every message
    const invalid = { status: 400, body: { error: { code: -32602 } } };
    const current = { 'mcp-protocol-version': MODERN, 'mcp-method': 'tools/list' };
    expect(await send({ method: 'tools/list' }, current)).toMatchObject(invalid);
    const incomplete = { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } };
    expect(await send({ method: 'tools/list', params: incomplete }, current)).toMatchObject(
      invalid,
    );
  });

  it('are answered for older versions, which start with a handshake', async () => {
    const start = (protocolVersion: string) =>
      send({ method: 'initialize', params: { protocolVersion, capabilities: {} } });
    const { body } = await start('2025-06-18');
    expect(body.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'matryo' },
    });
    expect((await start('2024-11-05')).body.result.protocolVersion).toBe('2025-11-25');

    const headers = { 'mcp-protocol-version': '2025-06-18' };
    const notification = { id: undefined, method: 'notifications/initialized' };
    expect(await send(notification, headers)).toEqual({ status: 202, body: null });
    expect((await send({ method: 'ping' }, headers)).body).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {},
    });
    const list = (await send({ method: 'tools/list' }, headers)).body.result;
    expect(Object.keys(list)).toEqual(['tools']);
    const params = { name: 'list_boards' };
    expect((await send({ method: 'tools/call', params }, headers)).body.result.isError).toBe(false);
    // 404 would tell these clients that their session is over
    expect(await send({ method: 'resources/list' }, headers)).toMatchObject({
      status: 200,
      body: { error: { code: -32601 } },
    });
  });

  it('are refused if they are not a single request', async () => {
    const codes = await Promise.all(
      ['{', '[]', '1', 'null', '{"id":1,"method":"ping"}', '{"jsonrpc":"2.0","id":1,"result":{}}']
        .map((text) => send(text))
        .map(async (res) => [(await res).status, (await res).body.error.code]),
    );
    expect(codes).toEqual([[400, -32700], ...Array.from({ length: 5 }, () => [400, -32600])]);
    expect(await send({ method: 'tools/list', params: [] })).toMatchObject({ status: 400 });
    expect(await modern('tools/call', { name: 'nope' }, { 'mcp-name': 'nope' })).toMatchObject({
      status: 200,
      body: { error: { code: -32602, message: 'Unknown tool: nope' } },
    });
  });
});

describe('MCP tools for reading', () => {
  it('tell which boards are public, also inside of others and for guests', async () => {
    const outer = getBoardDetail(db, me, shared).breadcrumbs.find((b) => b.title === 'Outer')!.id;
    const secret = add(me, ROOT_BOARD_ID, { title: 'Not public' });
    const readFlags = async (actor = me) => {
      const { boards } = await call('list_boards', {}, actor);
      return [
        Object.fromEntries(boards.map((b: { title: string; public?: true }) => [b.title, b.public]))
          .Shared,
        (await call('get_board', { boardId: shared }, actor)).public,
        (await call('get_entry', { entryId: card }, actor)).public,
      ];
    };
    expect(await readFlags()).toEqual([undefined, undefined, undefined]);
    const { path } = setPublicLink(db, me, outer, { expiresAt: null, allowVotes: false });
    expect(await readFlags()).toEqual([true, true, true]);
    expect(await readFlags(guest)).toEqual([true, true, true]);
    expect((await call('get_board', { boardId: ROOT_BOARD_ID })).public).toBeUndefined();
    expect((await call('get_entry', { entryId: secret })).public).toBeUndefined();
    // Assistants get to know that there is a link, but not the link itself
    const all = JSON.stringify([
      await call('list_boards'),
      await call('get_board', { boardId: outer }),
    ]);
    expect(all).not.toContain(path.split('/').at(-1));
    revokePublicLink(db, me, outer);
    expect(await readFlags()).toEqual([undefined, undefined, undefined]);
  });

  it('show boards and entries', async () => {
    addComment(db, guest, card, 'Paid');
    const label = createLabel(db, me, { name: 'Urgent', color: 'red' }).id;
    updateEntry(db, me, card, { labelIds: [label], dueDate: '2026-03-01' });

    const { boards } = await call('list_boards');
    expect(boards).toMatchObject([
      { id: 'root', title: 'Home', access: 'owner', columns: [{ title: 'To Do' }, {}, {}] },
      { title: 'Outer', inside: 'Home' },
      { id: shared, title: 'Shared', inside: 'Home › Outer' },
    ]);
    const board = await call('get_board', { boardId: shared });
    expect(board).toMatchObject({
      location: 'Home › To Do › Outer › To Do › Shared',
      link: `https://matryo.example/boards/${shared}`,
      labels: ['Urgent'],
      columns: [
        {
          title: 'To Do',
          entries: [
            {
              id: card,
              tasks: '1 of 2 done',
              labels: ['Urgent'],
              dueDate: '2026-03-01',
              comments: 1,
            },
          ],
        },
        {},
        {},
      ],
    });
    // Without the full text there is no revision either, so nobody overwrites it by accident
    expect(board.columns[0].entries[0].text.length).toBeLessThan(170);
    expect(board.columns[0].entries[0]).not.toHaveProperty('revision');

    expect(await call('get_entry', { entryId: card })).toMatchObject({
      description: expect.stringContaining('x'.repeat(500)),
      location: 'Home › To Do › Outer › To Do › Shared › To Do',
      labels: ['Urgent'],
      comments: [{ author: 'guest', text: 'Paid' }],
      revision: 2,
      link: `https://matryo.example/boards/${shared}#entry-${card}`,
    });
    expect((await call('search', { query: 'paid' })).results).toMatchObject([
      { id: card, comment: 'Paid', dueDate: '2026-03-01' },
    ]);
    expect((await call('search', { labels: ['urgent'], dueTo: '2026-03-01' })).results).toEqual([
      expect.objectContaining({ id: card }),
    ]);
    expect((await call('list_my_work')).entries).toMatchObject([{ id: card, labels: ['Urgent'] }]);
    expect((await call('list_my_work', { onlyAssigned: true })).entries).toEqual([]);
  });

  it('show only what the user can see', async () => {
    const secret = add(me, ROOT_BOARD_ID, { title: 'Secret' });
    createLabel(db, me, { name: 'Secret label', color: 'red' });
    const text = JSON.stringify([
      await call('list_boards', {}, guest),
      await call('get_board', { boardId: shared }, guest),
      await call('get_entry', { entryId: card }, guest),
      await call('search', { query: 'secret' }, guest),
      await call('search', { type: 'board' }, guest),
      await call('list_my_work', {}, guest),
    ]);
    expect(text).toContain('Invoice');
    expect(text).not.toMatch(/secret|outer/i);
    expect(await call('get_entry', { entryId: secret }, guest)).toEqual({
      error: 'Entry not found',
    });
    expect(await call('get_board', { boardId: secret }, guest)).toEqual({
      error: 'Board not found',
    });
  });

  it('are the only ones for tokens that cannot write', async () => {
    const { result } = (await modern('tools/list', {}, {}, { canWrite: false })).body;
    const names = result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(['list_boards', 'get_board', 'get_entry', 'search', 'list_my_work']);
    for (const { name } of MCP_TOOLS.filter((tool) => !names.includes(tool.name))) {
      expect(await call(name, {}, me, false)).toEqual({ error: `Unknown tool: ${name}` });
    }
  });
});

describe('MCP tools for writing', () => {
  it('create entries with labels, due dates, and link previews', async () => {
    createLabel(db, me, { name: 'Urgent', color: 'red' });
    const columnId = columnOf(me, shared, 1);
    const created = await call('create_entry', {
      columnId,
      type: 'card',
      title: 'New',
      labels: ['urgent'],
      dueDate: '2026-03-01',
    });
    expect(created).toMatchObject({ labels: ['Urgent'], dueDate: '2026-03-01', columnId });
    const link = { columnId, type: 'link', title: 'Page' };
    expect(await call('create_entry', { ...link, url: 'https://example.com/' })).toMatchObject({
      title: 'Page',
      description: 'Page text',
    });
    expect(await call('create_entry', { ...link, url: 'https://broken.example/' })).toMatchObject({
      url: 'https://broken.example/',
      description: '',
    });

    const count = () => getBoardDetail(db, me, shared).columns[1].entries.length;
    expect(count()).toBe(3);
    const invalid = [
      { ...link },
      { columnId, type: 'card', title: 'x', url: 'https://example.com/' },
      { columnId, type: 'card', title: 'x', labels: ['Unknown'] },
      { columnId, type: 'card', title: 'x', dueDate: '2026-02-30' },
      { columnId, type: 'card', title: 'x', color: 'red' },
      { columnId: 'nope', type: 'card', title: 'x' },
    ];
    const errors = [];
    for (const input of invalid) errors.push((await call('create_entry', input)).error);
    expect(errors).toEqual([
      expect.stringContaining('Links need a URL'),
      expect.stringContaining('Links need a URL'),
      'There is no label "Unknown". Labels on this board: Urgent',
      expect.stringContaining('dueDate: Enter a valid due date'),
      expect.stringContaining('color'),
      'Column not found',
    ]);
    expect(count()).toBe(3);
  });

  it('change entries only as they were read', async () => {
    const { revision } = await call('get_entry', { entryId: card });
    const done = columnOf(me, shared, 2);
    const changed = await call('update_entry', {
      entryId: card,
      revision,
      title: 'Bill',
      columnId: done,
      dueDate: '2026-03-01',
    });
    expect(changed).toMatchObject({ title: 'Bill', columnId: done, dueDate: '2026-03-01' });
    expect(changed.description).toContain('- [ ] b');
    const outdated = { entryId: card, revision, description: 'Overwritten' };
    expect((await call('update_entry', outdated)).error).toMatch(/changed somewhere else/);
    expect((await call('update_entry', { entryId: card, title: 'x' })).error).toMatch(/revision/);
    expect(getEntry(db, me, card).description).not.toBe('Overwritten');
    const { revision: next } = await call('get_entry', { entryId: card });
    expect(
      await call('update_entry', { entryId: card, revision: next, dueDate: null, archived: true }),
    ).toMatchObject({ dueDate: null, archived: true });
  });

  it('tell what is done, and change it', async () => {
    updateEntry(db, me, card, { dueDate: '2026-03-01' });
    const { revision } = await call('get_entry', { entryId: card });
    expect(await call('update_entry', { entryId: card, revision, done: true })).toMatchObject({
      done: true,
    });
    const board = await call('get_board', { boardId: shared });
    expect(board.columns[0].entries[0].done).toBe(true);
    expect(board.columns[2].marksEntriesAsDone).toBe(true);
    expect((await call('search', { done: true })).results).toMatchObject([
      { id: card, done: true },
    ]);
    expect((await call('list_my_work')).entries).toEqual([]);
  });

  it('respect roles, owners, and labels of other people', async () => {
    createLabel(db, me, { name: 'Unused', color: 'red' });
    // Moving something to a board of another person gives it to them, which the app asks about
    const own = add(guest, ROOT_BOARD_ID, { title: 'Mine' });
    const move = { entryId: own, revision: 1, columnId: columnOf(guest, shared) };
    expect((await call('update_entry', move, guest)).error).toMatch(
      /belongs to me.*The user has to do this in Matryo/,
    );
    expect(getBoardDetail(db, me, shared).columns[0].entries).toHaveLength(1);
    const { revision } = await call('get_entry', { entryId: card }, guest);
    const out = { entryId: card, revision, columnId: columnOf(guest, ROOT_BOARD_ID) };
    expect((await call('update_entry', out, guest)).error).toMatch(/Only the owner/);
    // Names of labels that the guest cannot see are not given away
    const labeled = await call('update_entry', { entryId: card, revision, labels: ['x'] }, guest);
    expect(labeled.error).toBe('There is no label "x". Labels on this board: none');
    expect(await call('add_comment', { entryId: card, text: 'Hello' }, guest)).toMatchObject({
      author: 'guest',
      text: 'Hello',
    });

    setBoardMember(db, me, shared, guest.id, 'viewer');
    const columnId = columnOf(me, shared);
    for (const [name, input] of [
      ['create_entry', { columnId, type: 'card', title: 'x' }],
      ['update_entry', { entryId: card, revision, title: 'x' }],
      ['add_comment', { entryId: card, text: 'x' }],
    ] as const) {
      expect(await call(name, input, guest), name).toEqual({
        error: 'You can only view this board',
      });
    }
  });
});
