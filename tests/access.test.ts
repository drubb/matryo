import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/lib/server/access.js';
import type { SessionUser } from '../src/lib/server/auth.js';

/**
 * Sends requests through the real hook and the real handlers. Every endpoint has to be listed
 * below, so a new one without a decision about access fails the first test.
 */
type Handler = (event: unknown) => Response | Promise<Response>;
const modules = import.meta.glob<Record<string, Handler>>('../src/routes/api/**/+server.ts', {
  eager: true,
});
const routes = Object.entries(modules).map(([file, handlers]) => {
  const route = file.replace('../src/routes', '').replace('/+server.ts', '');
  const names: string[] = [];
  const pattern = route.replace(/\[(\w+)\]/g, (_, name: string) => {
    names.push(name);
    return '([^/]+)';
  });
  return { route, names, regex: new RegExp(`^${pattern}$`), handlers };
});

type Name = 'alice' | 'bob' | 'admin' | 'viewer' | 'editor';
type Who = Name | 'aliceToken' | 'bobToken' | 'viewerToken' | 'nobody';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface Endpoint {
  /** `public`, `own` data of the caller, a single item that belongs to Alice, or `admin` only. */
  scope: 'public' | 'own' | 'item' | 'admin';
  body?: unknown;
  /** Endpoints the browser extension may use with a token. */
  token?: boolean;
  /**
   * What people get for items on a board Alice shares with them, as status for viewers and
   * editors. Labels, templates, and the trash of Alice are not part of what she shares.
   */
  shared?: [viewer: number, editor: number];
}

const READ: [number, number] = [200, 200];
const WRITE: [number, number] = [403, 200];
const CREATE: [number, number] = [403, 201];
const PRIVATE: [number, number] = [404, 404];

const card = { type: 'card', title: 'x' };
const ENDPOINTS: Record<string, Endpoint> = {
  'GET /api/auth/status': { scope: 'public' },
  'POST /api/auth/login': { scope: 'public' },
  'POST /api/auth/setup': { scope: 'public' },
  'POST /api/auth/invite': { scope: 'public' },
  'POST /api/auth/reset': { scope: 'public' },
  'POST /api/auth/logout': { scope: 'own' },
  'PATCH /api/auth/account': { scope: 'own' },
  'GET /api/auth/token': { scope: 'own' },
  'POST /api/auth/token': { scope: 'own' },
  'DELETE /api/auth/token': { scope: 'own' },
  'GET /api/settings': { scope: 'own' },
  'PATCH /api/settings': { scope: 'own' },
  'GET /api/events': { scope: 'own' },
  'GET /api/export': { scope: 'own' },
  'POST /api/import': { scope: 'own' },
  'GET /api/search': { scope: 'own' },
  'GET /api/boards/tree': { scope: 'own', token: true },
  'GET /api/entries/find-link': { scope: 'own', token: true },
  'GET /api/users': { scope: 'own' },
  'GET /api/labels': { scope: 'own' },
  'POST /api/labels': { scope: 'own' },
  'GET /api/templates': { scope: 'own' },
  'GET /api/trash': { scope: 'own' },
  'DELETE /api/trash': { scope: 'own' },
  'POST /api/uploads': { scope: 'own' },
  'POST /api/links/preview': { scope: 'own' },
  'GET /api/site-icon': { scope: 'own' },
  'GET /api/boards/[id]': { scope: 'item', token: true, shared: READ },
  'GET /api/boards/[id]/archive': { scope: 'item', shared: READ },
  'GET /api/boards/[id]/activity': { scope: 'item', shared: READ },
  'GET /api/boards/[id]/members': { scope: 'item', shared: READ },
  'PUT /api/boards/[id]/members/[userId]': {
    scope: 'item',
    body: { role: 'editor' },
    shared: [403, 403],
  },
  'DELETE /api/boards/[id]/members/[userId]': { scope: 'item', shared: [403, 403] },
  'POST /api/boards/[boardId]/columns': { scope: 'item', body: { title: 'x' }, shared: CREATE },
  'PATCH /api/columns/[id]': { scope: 'item', body: { title: 'x' }, shared: WRITE },
  'DELETE /api/columns/[id]': { scope: 'item', shared: WRITE },
  'GET /api/columns/[id]/stats': { scope: 'item', shared: READ },
  'POST /api/columns/[columnId]/entries': {
    scope: 'item',
    body: card,
    token: true,
    shared: CREATE,
  },
  'GET /api/entries/[id]': { scope: 'item', shared: READ },
  'PATCH /api/entries/[id]': { scope: 'item', body: { title: 'x' }, token: true, shared: WRITE },
  'DELETE /api/entries/[id]': { scope: 'item', shared: WRITE },
  'GET /api/entries/[id]/stats': { scope: 'item', shared: READ },
  'GET /api/entries/[id]/comments': { scope: 'item', shared: READ },
  'POST /api/entries/[id]/comments': { scope: 'item', body: { body: 'x' }, shared: CREATE },
  // The comment is by Alice, and only authors and owners can do this
  'PATCH /api/entries/[id]/comments/[commentId]': {
    scope: 'item',
    body: { body: 'x' },
    shared: [403, 403],
  },
  'DELETE /api/entries/[id]/comments/[commentId]': { scope: 'item', shared: [403, 403] },
  'POST /api/entries/[id]/convert': {
    scope: 'item',
    body: { targetType: 'collection' },
    shared: WRITE,
  },
  'PATCH /api/labels/[id]': { scope: 'item', body: { name: 'x' }, shared: PRIVATE },
  'DELETE /api/labels/[id]': { scope: 'item', shared: PRIVATE },
  // Saves the column titles as a template of the caller, so seeing the board is enough
  'POST /api/templates': {
    scope: 'item',
    body: { name: 'x', boardId: 'ALICE_BOARD' },
    shared: [201, 201],
  },
  // Taken back here, since a template for everyone is no secret. The test for those is further down.
  'PATCH /api/templates/[id]': { scope: 'item', body: { isShared: false }, shared: PRIVATE },
  'DELETE /api/templates/[id]': { scope: 'item', shared: PRIVATE },
  'DELETE /api/trash/[id]': { scope: 'item', shared: PRIVATE },
  'POST /api/trash/[id]/restore': { scope: 'item', shared: PRIVATE },
  'GET /api/uploads/[filename]': { scope: 'item', shared: READ },
  'GET /api/admin/users': { scope: 'admin' },
  'PATCH /api/admin/users/[id]': { scope: 'admin', body: { role: 'admin' } },
  'DELETE /api/admin/users/[id]': { scope: 'admin' },
  'POST /api/admin/users/[id]/reset-link': { scope: 'admin' },
  'POST /api/admin/invites': { scope: 'admin', body: {} },
  'DELETE /api/admin/invites/[id]': { scope: 'admin' },
};

const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex');
let dir: string;
let db: DatabaseSync;
const cookies = new Map<Who, string>();
const tokens = new Map<Who, string>();
const users = {} as Record<Name, SessionUser>;
let handle: (input: {
  event: unknown;
  resolve: (event: unknown) => Response | Promise<Response>;
}) => Promise<Response>;

async function request(
  who: Who,
  method: Method,
  url: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const full = new URL(url, 'http://localhost');
  const headers = new Headers({ origin: full.origin });
  if (tokens.has(who)) headers.set('authorization', `Bearer ${tokens.get(who)}`);
  if (body !== undefined && !(body instanceof FormData)) {
    headers.set('content-type', 'application/json');
  }
  const match = routes
    // Fixed paths win over parameters, as in SvelteKit
    .toSorted((a, b) => a.names.length - b.names.length)
    .find((r) => r.regex.test(full.pathname))!;
  const values = match.regex.exec(full.pathname)!.slice(1).map(decodeURIComponent);
  const event = {
    url: full,
    params: Object.fromEntries(match.names.map((name, i) => [name, values[i]])),
    request: new Request(full, {
      method,
      headers,
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
    }),
    cookies: { get: () => cookies.get(who), set: () => {}, delete: () => {} },
    locals: {},
    getClientAddress: () => '127.0.0.1',
  };
  const res = await handle({ event, resolve: (e) => match.handlers[method](e) });
  if (res.headers.get('content-type') === 'text/event-stream') {
    // Never ends on its own, so only read what comes first
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return { status: res.status, text: new TextDecoder().decode(value) };
  }
  return { status: res.status, text: await res.text() };
}

const json = async <T>(who: Who, method: Method, url: string, body?: unknown) => {
  const res = await request(who, method, url, body);
  expect(res.status, `${method} ${url}: ${res.text}`).toBeLessThan(300);
  return JSON.parse(res.text) as T;
};

/** Things Alice owns. Every word she stores contains `secret`, so leaks are easy to spot. */
interface Fixture {
  board: string;
  column: string;
  entry: string;
  comment: string;
  label: string;
  template: string;
  trash: string;
  upload: string;
}

async function createFixture(): Promise<Fixture> {
  const home = await json<{ columns: Array<{ id: string }> }>('alice', 'GET', '/api/boards/root');
  const homeColumn = `/api/columns/${home.columns[0].id}/entries`;
  const board = await json<{ id: string }>('alice', 'POST', homeColumn, {
    type: 'board',
    title: 'secret board',
  });
  const detail = await json<{ columns: Array<{ id: string }> }>(
    'alice',
    'GET',
    `/api/boards/${board.id}`,
  );
  const column = detail.columns[0].id;
  const form = new FormData();
  form.append('file', new File([PNG], 'a.png', { type: 'image/png' }));
  const upload = await json<{ url: string }>('alice', 'POST', '/api/uploads', form);
  const entry = await json<{ id: string }>('alice', 'POST', `/api/columns/${column}/entries`, {
    type: 'link',
    title: 'secret link',
    url: 'https://secret.example/',
    description: `secret text ![](${upload.url})`,
  });
  await json('alice', 'PATCH', `/api/entries/${entry.id}`, { isFavorite: true });
  const comment = await json<{ id: string }>('alice', 'POST', `/api/entries/${entry.id}/comments`, {
    body: 'secret comment',
  });
  const label = await json<{ id: string }>('alice', 'POST', '/api/labels', {
    name: `secret ${crypto.randomUUID().slice(0, 8)}`,
    color: 'red',
  });
  const template = await json<{ id: string }>('alice', 'POST', '/api/templates', {
    name: 'secret template',
    boardId: board.id,
  });
  const doomed = await json<{ id: string }>('alice', 'POST', `/api/columns/${column}/entries`, {
    type: 'card',
    title: 'secret deleted card',
  });
  const { trashId } = await json<{ trashId: string }>(
    'alice',
    'DELETE',
    `/api/entries/${doomed.id}`,
  );
  return {
    board: board.id,
    column,
    entry: entry.id,
    comment: comment.id,
    label: label.id,
    template: template.id,
    trash: trashId,
    upload: upload.url.split('/').at(-1)!,
  };
}

const share = (f: Fixture, who: Name, role: 'viewer' | 'editor') =>
  json('alice', 'PUT', `/api/boards/${f.board}/members/${users[who].id}`, { role });

function itemUrl(route: string, f: Fixture): string {
  const kinds: Array<[RegExp, string]> = [
    [/^\/api\/boards\//, f.board],
    [/^\/api\/columns\//, f.column],
    [/^\/api\/entries\/.*convert$/, f.board],
    [/^\/api\/entries\//, f.entry],
    [/^\/api\/labels\//, f.label],
    [/^\/api\/templates\//, f.template],
    [/^\/api\/trash\//, f.trash],
    [/^\/api\/uploads\//, f.upload],
    [/^\/api\/admin\/users\//, String(users.bob.id)],
    [/^\/api\/admin\/invites\//, 'none'],
  ];
  const id = kinds.find(([regex]) => regex.test(route))?.[1] ?? '';
  return route
    .replace(/\[\w+\]/, id)
    .replace('[userId]', String(users.admin.id))
    .replace('[commentId]', f.comment);
}

const bodyFor = (endpoint: Endpoint, f: Fixture) =>
  endpoint.body && JSON.parse(JSON.stringify(endpoint.body).replace('ALICE_BOARD', f.board));

const list = (scope: Endpoint['scope']) =>
  Object.entries(ENDPOINTS)
    .filter(([, e]) => e.scope === scope)
    .map(([key, endpoint]) => {
      const [method, route] = key.split(' ') as [Method, string];
      return { key, method, route, endpoint };
    });

/** Everything in the database that belongs to Alice, to prove that nothing changed. */
const aliceData = () =>
  JSON.stringify(
    [
      'entries',
      'columns',
      'labels',
      'templates',
      'trash',
      'favorite_entries',
      'uploads',
      'board_members',
      'entry_assignees',
      'comments',
      'activity',
    ].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()),
  );

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-access-'));
  process.env.DATABASE_PATH = path.join(dir, 'matryo.db');
  process.env.MATRYO_SETUP_CODE = 'TEST';
  delete process.env.MATRYO_USERNAME;
  const { getDb } = await import('../src/lib/server/db.js');
  const auth = await import('../src/lib/server/auth.js');
  const { addUser } = await import('./helpers.js');
  db = getDb();
  for (const name of ['admin', 'alice', 'bob', 'viewer', 'editor'] as const) {
    const actor: Actor = addUser(db, name, name === 'admin' ? 'admin' : 'user');
    const session = auth.createSession(db, actor.id);
    cookies.set(name, session);
    users[name] = auth.getSessionUser(db, session)!.user;
  }
  tokens.set('aliceToken', auth.generateApiToken(db, users.alice.id).token);
  tokens.set('bobToken', auth.generateApiToken(db, users.bob.id).token);
  tokens.set('viewerToken', auth.generateApiToken(db, users.viewer.id).token);
  handle = (await import('../src/hooks.server.js')).handle as unknown as typeof handle;
});

afterAll(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('access to every endpoint', () => {
  it('knows all endpoints', () => {
    const existing = routes.flatMap((r) => Object.keys(r.handlers).map((m) => `${m} ${r.route}`));
    expect(Object.keys(ENDPOINTS).toSorted()).toEqual(existing.toSorted());
  });

  it('turns away visitors who are not signed in', async () => {
    const f = await createFixture();
    const before = aliceData();
    for (const { key, method, route, endpoint } of [
      ...list('own'),
      ...list('item'),
      ...list('admin'),
    ]) {
      const res = await request('nobody', method, itemUrl(route, f), bodyFor(endpoint, f));
      expect(res.status, key).toBe(401);
      expect(res.text, key).not.toContain('secret');
    }
    expect(aliceData()).toBe(before);
  });

  it("answers 404 for other users' items, even to admins, and changes nothing", async () => {
    const f = await createFixture();
    const before = aliceData();
    for (const who of ['bob', 'admin'] as const) {
      for (const { key, method, route, endpoint } of list('item')) {
        const res = await request(who, method, itemUrl(route, f), bodyFor(endpoint, f));
        expect(res.status, `${key} as ${who}`).toBe(404);
        expect(res.text, `${key} as ${who}`).not.toContain('secret');
      }
    }
    expect(aliceData()).toBe(before);
  });

  it('gives owners access to their own items', async () => {
    for (const { key, method, route, endpoint } of list('item')) {
      const f = await createFixture();
      if (key === 'DELETE /api/boards/[id]/members/[userId]') await share(f, 'admin', 'viewer');
      const res = await request('alice', method, itemUrl(route, f), bodyFor(endpoint, f));
      expect(res.status, `${key}: ${res.text}`).toBeLessThan(300);
    }
  });

  // Tries every endpoint several times, which can take too long for the default on CI machines
  it(
    'gives viewers and editors exactly what the board is shared for',
    { timeout: 30_000 },
    async () => {
      for (const { key, method, route, endpoint } of list('item')) {
        expect(endpoint.shared, `${key} needs a decision about shared boards`).toBeDefined();
        for (const [index, who] of (['viewer', 'editor'] as const).entries()) {
          const f = await createFixture();
          await share(f, who, who);
          const before = aliceData();
          const send = (as: Who) => request(as, method, itemUrl(route, f), bodyFor(endpoint, f));
          const res = await send(who);
          expect(res.status, `${key} as ${who}: ${res.text}`).toBe(endpoint.shared![index]);
          if (res.status >= 400) expect(aliceData(), `${key} as ${who}`).toBe(before);
          if (who === 'viewer') {
            const expected = endpoint.token ? endpoint.shared![0] : 403;
            expect((await send('viewerToken')).status, `${key} with a token`).toBe(expected);
          }

          await json('alice', 'DELETE', `/api/boards/${f.board}/members/${users[who].id}`);
          if (method === 'GET') expect((await send(who)).status, `${key} after removal`).toBe(404);
        }
      }
    },
  );

  it('shows shared boards in lists until access ends, but nothing around them', async () => {
    const f = await createFixture();
    const urls = ['/api/boards/tree', '/api/search?q=secret', `/api/boards/${f.board}`];
    await share(f, 'bob', 'viewer');
    for (const url of urls) {
      const { text } = await request('bob', 'GET', url);
      expect(text, url).toContain(f.board);
      expect(text, url).not.toContain(users.alice.rootBoardId);
      expect(text, url).not.toContain('To Do › secret');
    }
    // Labels that are not used on the board stay private
    expect((await request('bob', 'GET', `/api/boards/${f.board}`)).text).not.toMatch(
      /secret \w{8}"/,
    );
    // An export only has the user's own boards
    expect((await request('bob', 'GET', '/api/export')).text).not.toContain('secret');
    await json('bob', 'DELETE', `/api/boards/${f.board}/members/me`);
    for (const url of urls) expect((await request('bob', 'GET', url)).text).not.toContain('secret');
  });

  it("keeps other users' data out of lists, search, and exports", async () => {
    await createFixture();
    const before = aliceData();
    for (const url of [
      '/api/boards/tree',
      '/api/boards/root',
      '/api/boards/root/archive',
      '/api/search?q=secret',
      '/api/entries/find-link?url=https://secret.example/',
      '/api/labels',
      '/api/templates',
      '/api/trash',
      '/api/export',
      '/api/settings',
    ]) {
      const own = await request('alice', 'GET', url);
      expect(own.status, url).toBe(200);
      const other = await request('bob', 'GET', url);
      expect(other.status, url).toBe(200);
      // The search term itself is not part of any answer
      expect(other.text, url).not.toContain('secret');
    }
    for (const url of ['/api/boards/tree', '/api/search?q=secret', '/api/labels', '/api/export']) {
      expect((await request('alice', 'GET', url)).text, url).toContain('secret');
    }
    await json('bob', 'DELETE', '/api/trash');
    expect(aliceData()).toBe(before);
  });

  it('offers templates to everyone until their owner or an admin takes them back', async () => {
    const f = await createFixture();
    const url = `/api/templates/${f.template}`;
    const lists = async (who: Who) =>
      (await request(who, 'GET', '/api/templates')).text.includes(f.template);
    const home = await json<{ columns: Array<{ id: string }> }>('bob', 'GET', '/api/boards/root');
    const use = () =>
      request('bob', 'POST', `/api/columns/${home.columns[0].id}/entries`, {
        type: 'board',
        title: 'x',
        templateId: f.template,
      });
    expect([await lists('bob'), await lists('admin'), (await use()).status]).toEqual([
      false,
      false,
      404,
    ]);

    await json('alice', 'PATCH', url, { isShared: true });
    expect([await lists('bob'), await lists('admin'), (await use()).status]).toEqual([
      true,
      true,
      201,
    ]);
    const before = aliceData();
    for (const who of ['bob', 'admin'] as const) {
      expect((await request(who, 'PATCH', url, { isShared: false })).status, who).toBe(403);
    }
    expect((await request('bob', 'DELETE', url)).status).toBe(403);
    expect((await request('bobToken', 'GET', '/api/templates')).status).toBe(403);
    // Neither the board it came from nor an export of somebody else is part of the offer
    expect((await request('bob', 'GET', `/api/boards/${f.board}`)).status).toBe(404);
    expect((await request('bob', 'GET', '/api/export')).text).not.toContain('secret');
    expect(aliceData()).toBe(before);

    await json('alice', 'PATCH', url, { isShared: false });
    expect([await lists('bob'), (await use()).status]).toEqual([false, 404]);
    expect((await request('admin', 'DELETE', url)).status).toBe(404);
    await json('alice', 'PATCH', url, { isShared: true });
    await json('admin', 'DELETE', url);
    expect([await lists('alice'), await lists('bob')]).toEqual([false, false]);
  });

  it('limits API tokens to the extension endpoints and to their user', async () => {
    const f = await createFixture();
    for (const { key, method, route, endpoint } of [
      ...list('own'),
      ...list('item'),
      ...list('admin'),
    ]) {
      const send = (who: Who) => request(who, method, itemUrl(route, f), bodyFor(endpoint, f));
      if (!endpoint.token) {
        expect((await send('aliceToken')).status, key).toBe(403);
        continue;
      }
      expect((await send('aliceToken')).status, key).toBeLessThan(300);
      const other = await send('bobToken');
      if (endpoint.scope === 'item') expect(other.status, key).toBe(404);
      expect(other.text, key).not.toContain('secret');
    }
  });

  it('reserves account management for admins', async () => {
    const f = await createFixture();
    for (const { key, method, route, endpoint } of list('admin')) {
      const res = await request('alice', method, itemUrl(route, f), bodyFor(endpoint, f));
      expect(res.status, key).toBe(403);
    }
    const { users: accounts } = await json<{ users: unknown[] }>(
      'admin',
      'GET',
      '/api/admin/users',
    );
    expect(accounts).toHaveLength(5);
    expect(JSON.stringify(accounts)).not.toMatch(/hash|rootBoard/i);
  });

  it("does not move, copy, or unlock anything through references to other users' data", async () => {
    const f = await createFixture();
    const home = await json<{ columns: Array<{ id: string }> }>('bob', 'GET', '/api/boards/root');
    const mine = await json<{ id: string }>(
      'bob',
      'POST',
      `/api/columns/${home.columns[0].id}/entries`,
      { type: 'card', title: 'mine', description: `![](/api/uploads/${f.upload})` },
    );
    const patch = (body: unknown) => request('bob', 'PATCH', `/api/entries/${mine.id}`, body);
    expect((await patch({ columnId: f.column })).status).toBe(404);
    expect((await patch({ targetBoardId: f.board })).status).toBe(404);
    expect((await patch({ labelIds: [f.label] })).status).toBe(404);
    const fromTemplate = { type: 'board', title: 'x', templateId: f.template };
    const created = await request(
      'bob',
      'POST',
      `/api/columns/${home.columns[0].id}/entries`,
      fromTemplate,
    );
    expect(created.status).toBe(404);

    // Writing down the address of an image does not unlock it, and neither does an import
    const image = `/api/uploads/${f.upload}`;
    expect((await request('bob', 'GET', image)).status).toBe(404);
    const exported = await json<Record<string, unknown>>('bob', 'GET', '/api/export');
    expect(exported.uploads).toEqual([]);
    const fake = Buffer.from('fake').toString('base64');
    exported.uploads = [{ name: f.upload, data: fake }];
    await json('bob', 'POST', '/api/import', exported);
    expect((await request('bob', 'GET', image)).status).toBe(404);
    expect(fs.readFileSync(path.join(dir, 'uploads', f.upload))).toEqual(PNG);
    // The imported file got a name of its own
    const text = (await request('bob', 'GET', '/api/export')).text;
    expect(text).not.toContain(f.upload);
    expect(text).toContain(fake);
  });

  it("imports another user's export as a separate copy", async () => {
    const f = await createFixture();
    const before = aliceData();
    const exported = await json('alice', 'GET', '/api/export');
    await json('bob', 'POST', '/api/import', exported);
    const after = (await request('bob', 'GET', '/api/search?q=secret')).text;
    expect(after).toContain('secret board');
    expect(after).not.toContain(f.board);
    expect((await request('bob', 'GET', `/api/boards/${f.board}`)).status).toBe(404);
    await json('bob', 'POST', '/api/import', await json('admin', 'GET', '/api/export'));
    expect((await request('bob', 'GET', '/api/search?q=secret')).text).not.toContain('secret');
    // Only rows of other users changed, so everything of Alice is still there
    for (const id of [f.board, f.column, f.entry, f.label, f.template, f.trash, f.upload]) {
      expect(before).toContain(id);
      expect(aliceData()).toContain(id);
    }
    expect((await request('alice', 'GET', `/api/uploads/${f.upload}`)).status).toBe(200);
  });
});
