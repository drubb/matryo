import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/lib/server/access.js';
import type { SessionUser } from '../src/lib/server/auth.js';
import { API_TOKEN_SCOPES, type ApiTokenScope } from '../src/lib/types.js';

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
/** `alice:read` is Alice with a token for that scope. */
type Who = Name | `${'alice' | 'bob' | 'viewer'}:${ApiTokenScope}` | 'nobody';
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface Endpoint {
  /** `public`, `own` data of the caller, a single item that belongs to Alice, or `admin` only. */
  scope: 'public' | 'own' | 'item' | 'admin';
  body?: unknown;
  /** Scopes of API tokens that can use the endpoint. Without any, it needs a browser session. */
  tokens?: readonly ApiTokenScope[];
  /**
   * What people get for items on a board Alice shares with them, as status for viewers and
   * editors. Labels, templates, and the trash of Alice are not part of what she shares.
   */
  shared?: [viewer: number, editor: number];
}

/** These only work on a board that is shared with somebody. */
const NEEDS_MEMBER = new Set(['DELETE /api/boards/[id]/members/[userId]']);

const READ: [number, number] = [200, 200];
const WRITE: [number, number] = [403, 200];
const CREATE: [number, number] = [403, 201];
const PRIVATE: [number, number] = [404, 404];

const ANY_TOKEN: ApiTokenScope[] = ['extension', 'read', 'write'];
const READERS: ApiTokenScope[] = ['read', 'write'];
const SAVERS: ApiTokenScope[] = ['extension', 'write'];
const WRITERS: ApiTokenScope[] = ['write'];

const card = { type: 'card', title: 'x' };
const ENDPOINTS: Record<string, Endpoint> = {
  'GET /api/auth/status': { scope: 'public' },
  'POST /api/auth/login': { scope: 'public' },
  'POST /api/auth/setup': { scope: 'public' },
  'POST /api/auth/invite': { scope: 'public' },
  'POST /api/auth/reset': { scope: 'public' },
  // The address contains a token of its own, see the test further down
  'GET /api/calendar/[token].ics': { scope: 'public' },
  // These too. What they show is tested further down, and in tests/public-links.test.ts
  'GET /api/public/[token]/entries/[id]': { scope: 'public' },
  'GET /api/public/[token]/entries/[id]/icon': { scope: 'public' },
  'PUT /api/public/[token]/entries/[id]/votes': { scope: 'public', body: { count: 1 } },
  'GET /api/public/[token]/events': { scope: 'public' },
  'GET /api/public/[token]/uploads/[filename]': { scope: 'public' },
  'GET /api/public/[token]/attachments/[id]': { scope: 'public' },
  'POST /api/auth/logout': { scope: 'own' },
  'PATCH /api/auth/account': { scope: 'own' },
  'GET /api/auth/tokens': { scope: 'own' },
  'POST /api/auth/tokens': { scope: 'own', body: { name: 'x', scope: 'write' } },
  'DELETE /api/auth/tokens/[id]': { scope: 'item', shared: PRIVATE },
  'GET /api/settings': { scope: 'own' },
  'PATCH /api/settings': { scope: 'own' },
  'GET /api/events': { scope: 'own' },
  'GET /api/export': { scope: 'own', tokens: READERS },
  'POST /api/import': { scope: 'own' },
  'POST /api/import/content': { scope: 'own' },
  // Not reachable without a valid token, so no test contacts Trello
  'POST /api/import/trello/boards': { scope: 'own' },
  'POST /api/import/trello/board': { scope: 'own' },
  'POST /api/import/trello/page': { scope: 'own' },
  'POST /api/import/trello/file': { scope: 'own' },
  'GET /api/search': { scope: 'own', tokens: READERS },
  'GET /api/search/labels': { scope: 'own', tokens: READERS },
  // Every tool has a test of its own in `mcp.test.ts`
  'POST /api/mcp': { scope: 'own', tokens: READERS },
  'GET /api/mcp': { scope: 'own', tokens: READERS },
  'DELETE /api/mcp': { scope: 'own', tokens: READERS },
  'GET /api/boards/tree': { scope: 'own', tokens: ANY_TOKEN },
  'GET /api/entries/find-link': { scope: 'own', tokens: ANY_TOKEN },
  'GET /api/users': { scope: 'own' },
  'GET /api/labels': { scope: 'own', tokens: READERS },
  'POST /api/labels': { scope: 'own', tokens: WRITERS },
  'GET /api/templates': { scope: 'own', tokens: READERS },
  'GET /api/trash': { scope: 'own', tokens: READERS },
  'DELETE /api/trash': { scope: 'own' },
  'POST /api/uploads': { scope: 'own', body: new FormData(), tokens: WRITERS },
  'POST /api/links/preview': { scope: 'own', tokens: WRITERS },
  'GET /api/site-icon': { scope: 'own' },
  'GET /api/boards/[id]': { scope: 'item', tokens: ANY_TOKEN, shared: READ },
  'GET /api/boards/[id]/archive': { scope: 'item', tokens: READERS, shared: READ },
  'GET /api/boards/[id]/activity': { scope: 'item', tokens: READERS, shared: READ },
  'GET /api/boards/[id]/members': { scope: 'item', tokens: READERS, shared: READ },
  'PUT /api/boards/[id]/members/[userId]': {
    scope: 'item',
    body: { role: 'editor' },
    shared: [403, 403],
  },
  'DELETE /api/boards/[id]/members/[userId]': { scope: 'item', shared: [403, 403] },
  // Whoever knows a public link can use it, so only the owner gets to see it
  'GET /api/boards/[id]/public-link': { scope: 'item', shared: [403, 403] },
  'PUT /api/boards/[id]/public-link': {
    scope: 'item',
    body: { expiresAt: null },
    shared: [403, 403],
  },
  'DELETE /api/boards/[id]/public-link': { scope: 'item', shared: [403, 403] },
  'PUT /api/boards/[id]/voting': {
    scope: 'item',
    tokens: WRITERS,
    body: { enabled: false, limit: null, stackable: false },
    shared: WRITE,
  },
  'DELETE /api/boards/[id]/votes': { scope: 'item', shared: WRITE },
  'POST /api/boards/[boardId]/columns': {
    scope: 'item',
    tokens: WRITERS,
    body: { title: 'x' },
    shared: CREATE,
  },
  'PATCH /api/columns/[id]': {
    scope: 'item',
    tokens: WRITERS,
    body: { title: 'x' },
    shared: WRITE,
  },
  'DELETE /api/columns/[id]': { scope: 'item', tokens: WRITERS, shared: WRITE },
  'GET /api/columns/[id]/stats': { scope: 'item', tokens: READERS, shared: READ },
  'POST /api/columns/[columnId]/entries': {
    scope: 'item',
    body: card,
    tokens: SAVERS,
    shared: CREATE,
  },
  'GET /api/entries/[id]': { scope: 'item', tokens: READERS, shared: READ },
  'PATCH /api/entries/[id]': { scope: 'item', body: { title: 'x' }, tokens: SAVERS, shared: WRITE },
  'DELETE /api/entries/[id]': { scope: 'item', tokens: WRITERS, shared: WRITE },
  'POST /api/entries/bulk': {
    scope: 'item',
    tokens: WRITERS,
    body: { action: 'delete', ids: ['ALICE_ENTRY'] },
    shared: WRITE,
  },
  'POST /api/entries/[id]/duplicate': { scope: 'item', tokens: WRITERS, shared: CREATE },
  'GET /api/entries/[id]/stats': { scope: 'item', tokens: READERS, shared: READ },
  // Everyone who can see an entry has a vote
  'GET /api/entries/[id]/votes': { scope: 'item', tokens: READERS, shared: READ },
  'PUT /api/entries/[id]/votes': { scope: 'item', tokens: WRITERS, shared: READ },
  'DELETE /api/entries/[id]/votes': { scope: 'item', tokens: WRITERS, shared: READ },
  'GET /api/entries/[id]/comments': { scope: 'item', tokens: READERS, shared: READ },
  'POST /api/entries/[id]/comments': {
    scope: 'item',
    tokens: WRITERS,
    body: { body: 'x' },
    shared: CREATE,
  },
  'GET /api/entries/[id]/attachments': { scope: 'item', tokens: READERS, shared: READ },
  'POST /api/entries/[id]/attachments': {
    scope: 'item',
    tokens: WRITERS,
    body: { stands: 'for a file' },
    shared: CREATE,
  },
  'GET /api/attachments/[id]': { scope: 'item', tokens: READERS, shared: READ },
  'DELETE /api/attachments/[id]': { scope: 'item', tokens: WRITERS, shared: WRITE },
  'POST /api/attachments/[id]/restore': { scope: 'item', tokens: WRITERS, shared: WRITE },
  // The comment is by Alice, and only authors and owners can do this
  'PATCH /api/entries/[id]/comments/[commentId]': {
    scope: 'item',
    tokens: WRITERS,
    body: { body: 'x' },
    shared: [403, 403],
  },
  'DELETE /api/entries/[id]/comments/[commentId]': {
    scope: 'item',
    tokens: WRITERS,
    shared: [403, 403],
  },
  'GET /api/entries/[id]/versions': { scope: 'item', shared: WRITE },
  'DELETE /api/entries/[id]/versions': { scope: 'item', shared: [403, 403] },
  'POST /api/entries/[id]/convert': {
    scope: 'item',
    tokens: WRITERS,
    body: { targetType: 'collection' },
    shared: WRITE,
  },
  'PATCH /api/labels/[id]': {
    scope: 'item',
    tokens: WRITERS,
    body: { color: 'blue' },
    shared: PRIVATE,
  },
  'DELETE /api/labels/[id]': { scope: 'item', tokens: WRITERS, shared: PRIVATE },
  // Saves the column titles as a template of the caller, so seeing the board is enough
  'POST /api/templates': {
    scope: 'item',
    tokens: WRITERS,
    body: { name: 'x', boardId: 'ALICE_BOARD', includeEntries: true },
    shared: [201, 201],
  },
  'GET /api/templates/[id]': { scope: 'item', tokens: READERS, shared: PRIVATE },
  // Taken back here, since a template for everyone is no secret. The test for those is further down.
  'PATCH /api/templates/[id]': {
    scope: 'item',
    tokens: WRITERS,
    body: { isShared: false },
    shared: PRIVATE,
  },
  'DELETE /api/templates/[id]': { scope: 'item', tokens: WRITERS, shared: PRIVATE },
  'DELETE /api/trash/[id]': { scope: 'item', shared: PRIVATE },
  'POST /api/trash/restore': {
    scope: 'item',
    tokens: WRITERS,
    body: { ids: ['ALICE_TRASH'] },
    shared: PRIVATE,
  },
  'POST /api/trash/[id]/restore': { scope: 'item', tokens: WRITERS, shared: PRIVATE },
  'GET /api/uploads/[filename]': { scope: 'item', tokens: READERS, shared: READ },
  'GET /api/inbox': { scope: 'own' },
  // Items of others stay as they are, see tests/inbox.test.ts
  'POST /api/inbox/read': { scope: 'own', body: { upTo: 1_000_000 } },
  'GET /api/push': { scope: 'own' },
  // Without keys, since the test must not contact a push service. See tests/push.test.ts
  'POST /api/push/devices': { scope: 'own', body: {} },
  'DELETE /api/push/devices/[id]': { scope: 'item', shared: PRIVATE },
  'GET /api/admin/users': { scope: 'admin' },
  'PATCH /api/admin/users/[id]': { scope: 'admin', body: { role: 'admin' } },
  'DELETE /api/admin/users/[id]': { scope: 'admin' },
  'POST /api/admin/users/[id]/reset-link': { scope: 'admin' },
  'POST /api/admin/invites': { scope: 'admin', body: {} },
  'DELETE /api/admin/invites/[id]': { scope: 'admin' },
  'PUT /api/admin/trello-key': { scope: 'admin', body: { key: null } },
  // Without a password, since the other tests need their data. See tests/reset.test.ts
  'POST /api/admin/reset': { scope: 'admin', body: {} },
  // Only for the first admin. See tests/backups.test.ts
  'GET /api/admin/backups': { scope: 'admin' },
  'POST /api/admin/backups': { scope: 'admin' },
  'DELETE /api/admin/backups/[name]': { scope: 'admin' },
  'POST /api/admin/backups/[name]/restore': { scope: 'admin', body: {} },
};

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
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
): Promise<{ status: number; text: string; headers: Headers }> {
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
    route: { id: match.route },
    getClientAddress: () => '127.0.0.1',
  };
  const res = await handle({ event, resolve: (e) => match.handlers[method](e) });
  if (res.headers.get('content-type') === 'text/event-stream') {
    // Never ends on its own, so only read what comes first
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return { status: res.status, text: new TextDecoder().decode(value), headers: res.headers };
  }
  return { status: res.status, text: await res.text(), headers: res.headers };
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
  attachment: string;
  token: string;
  device: string;
}

const VOTING = { enabled: true, limit: 3, stackable: false };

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
  await json('alice', 'PUT', `/api/boards/${board.id}/voting`, VOTING);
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
  const attachment = await json<{ id: string }>(
    'alice',
    'POST',
    `/api/entries/${entry.id}/attachments`,
    'secret file',
  );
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
  const token = await json<{ id: string }>('alice', 'POST', '/api/auth/tokens', {
    name: 'secret token',
    scope: 'read',
  });
  const device = crypto.randomUUID();
  db.prepare(
    `INSERT OR REPLACE INTO push_devices (id, user_id, session_hash, endpoint, p256dh, auth, name)
     VALUES (?, ?, ?, 'https://push.invalid/secret', 'secret', 'secret', 'secret device')`,
  ).run(
    device,
    users.alice.id,
    crypto.createHash('sha256').update(cookies.get('alice')!).digest('hex'),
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
    attachment: attachment.id,
    token: token.id,
    device,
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
    [/^\/api\/attachments\//, f.attachment],
    [/^\/api\/auth\/tokens\//, f.token],
    [/^\/api\/push\/devices\//, f.device],
    [/^\/api\/admin\/users\//, String(users.bob.id)],
    [/^\/api\/admin\/invites\//, 'none'],
    [/^\/api\/admin\/backups\//, 'none'],
  ];
  const id = kinds.find(([regex]) => regex.test(route))?.[1] ?? '';
  return route
    .replace(/\[\w+\]/, id)
    .replace('[userId]', String(users.admin.id))
    .replace('[commentId]', f.comment);
}

const bodyFor = ({ body }: Endpoint, f: Fixture): unknown =>
  body instanceof FormData
    ? body
    : body &&
      JSON.parse(
        JSON.stringify(body)
          .replace('ALICE_BOARD', f.board)
          .replace('ALICE_ENTRY', f.entry)
          .replace('ALICE_TRASH', f.trash),
      );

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
      'entry_versions',
      'attachments',
      'template_contents',
      'entry_votes',
      'inbox_items',
      'push_devices',
      'public_links',
      'visitor_votes',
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
  for (const name of ['alice', 'bob', 'viewer'] as const) {
    for (const scope of API_TOKEN_SCOPES) {
      const { token } = auth.createApiToken(db, users[name].id, { name: scope, scope });
      tokens.set(`${name}:${scope}`, token);
    }
  }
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

  // Tries every endpoint, which can take too long for the default on CI machines
  it('gives owners access to their own items', { timeout: 30_000 }, async () => {
    for (const { key, method, route, endpoint } of list('item')) {
      const f = await createFixture();
      if (NEEDS_MEMBER.has(key)) await share(f, 'admin', 'viewer');
      const res = await request('alice', method, itemUrl(route, f), bodyFor(endpoint, f));
      expect(res.status, `${key}: ${res.text}`).toBeLessThan(300);
    }
  });

  it('tells browsers and proxies what they may keep', async () => {
    const f = await createFixture();
    // Only images and site icons may stay on the device, and never in a shared cache
    const mayStay = new Set(['GET /api/uploads/[filename]', 'GET /api/site-icon']);
    for (const { key, method, route, endpoint } of [...list('own'), ...list('item')]) {
      if (method !== 'GET') continue;
      const res = await request('alice', method, itemUrl(route, f), bodyFor(endpoint, f));
      const rule = res.headers.get('cache-control');
      expect(rule, key).toMatch(mayStay.has(key) ? /^private, / : /no-store|no-cache/);
      const refused = await request('nobody', method, itemUrl(route, f));
      expect(refused.headers.get('cache-control'), key).toBe('private, no-store');
    }
    const signedOut = await request('nobody', 'POST', '/api/auth/login', {});
    expect(signedOut.headers.get('cache-control')).toBe('private, no-store');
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
            for (const scope of API_TOKEN_SCOPES) {
              const expected = endpoint.tokens?.includes(scope) ? endpoint.shared![0] : 403;
              const { status } = await send(`viewer:${scope}`);
              expect(status, `${key} with a token for ${scope}`).toBe(expected);
            }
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
      '/api/auth/tokens',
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
    expect((await request('bob:extension', 'GET', '/api/templates')).status).toBe(403);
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

  // Creates new data for every endpoint, which takes longer on slow machines
  it.each(API_TOKEN_SCOPES)(
    'limits %s tokens to their scope and their user',
    { timeout: 30_000 },
    async (scope) => {
      for (const { key, method, route, endpoint } of [
        ...list('own'),
        ...list('item'),
        ...list('admin'),
      ]) {
        // A new one each time, since some of the requests delete what they are about
        const f = await createFixture();
        if (NEEDS_MEMBER.has(key)) await share(f, 'admin', 'viewer');
        const before = aliceData();
        const send = (who: Who) => request(who, method, itemUrl(route, f), bodyFor(endpoint, f));
        if (!endpoint.tokens?.includes(scope)) {
          expect((await send(`alice:${scope}`)).status, key).toBe(403);
          expect(aliceData(), key).toBe(before);
          continue;
        }
        const other = await send(`bob:${scope}`);
        if (endpoint.scope === 'item') expect(other.status, key).toBe(404);
        expect(other.text, key).not.toContain('secret');
        expect(aliceData(), key).toBe(before);

        const { status, text } = await send(`alice:${scope}`);
        // Some of these are sent without the input they need, or exist only to answer with 405
        if (endpoint.scope === 'item') expect(status, `${key}: ${text}`).toBeLessThan(300);
        else expect([200, 201, 400, 405], `${key}: ${text}`).toContain(status);
      }
    },
  );

  it('refuses tokens of admins for account management, and expired or revoked ones', async () => {
    const { createApiToken, revokeApiToken } = await import('../src/lib/server/auth.js');
    const admin = createApiToken(db, users.admin.id, { name: 'x', scope: 'write' });
    tokens.set('alice:write', admin.token);
    try {
      for (const { key, method, route, endpoint } of list('admin')) {
        const url = itemUrl(route, await createFixture());
        expect((await request('alice:write', method, url, endpoint.body)).status, key).toBe(403);
      }
      const tree = () => request('alice:write', 'GET', '/api/boards/tree');
      expect((await tree()).status).toBe(200);
      const expire = db.prepare(
        `UPDATE api_tokens SET expires_at = datetime('now', ?) WHERE id = ?`,
      );
      expire.run('+1 minute', admin.id);
      expect((await tree()).status).toBe(200);
      expire.run('-1 second', admin.id);
      expect((await tree()).status).toBe(401);
      expire.run('+1 minute', admin.id);
      revokeApiToken(db, users.admin.id, admin.id);
      expect((await tree()).status).toBe(401);
    } finally {
      const again = createApiToken(db, users.alice.id, { name: 'x', scope: 'write' });
      tokens.set('alice:write', again.token);
    }
  });

  it('shows a calendar only for its own kind of token, which opens nothing else', async () => {
    const f = await createFixture();
    await json('alice', 'PATCH', `/api/entries/${f.entry}`, { dueDate: '2026-03-01' });
    const feed = (who: Who, token: string) =>
      request(who, 'GET', `/api/calendar/${encodeURIComponent(token)}.ics`);
    const calendar = tokens.get('alice:calendar')!;
    for (const who of ['nobody', 'bob'] as const) {
      const res = await feed(who, calendar);
      expect(res.status).toBe(200);
      expect(res.text).toContain('SUMMARY:secret link');
    }
    expect((await feed('nobody', tokens.get('bob:calendar')!)).text).not.toContain('secret');
    for (const token of [tokens.get('alice:write')!, tokens.get('alice:read')!, 'mtr_x', f.token]) {
      const res = await feed('alice', token);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('secret');
    }

    const { createApiToken, revokeApiToken } = await import('../src/lib/server/auth.js');
    const { updateUser } = await import('../src/lib/server/users.js');
    const own = createApiToken(db, users.alice.id, { name: 'x', scope: 'calendar' });
    const status = async () => (await feed('nobody', own.token)).status;
    updateUser(db, users.alice.id, { disabled: true });
    expect(await status()).toBe(404);
    updateUser(db, users.alice.id, { disabled: false });
    cookies.set(
      'alice',
      (await import('../src/lib/server/auth.js')).createSession(db, users.alice.id),
    );
    expect(await status()).toBe(200);
    db.prepare(`UPDATE api_tokens SET expires_at = datetime('now', '-1 second') WHERE id = ?`).run(
      own.id,
    );
    expect(await status()).toBe(404);
    db.prepare('UPDATE api_tokens SET expires_at = NULL WHERE id = ?').run(own.id);
    expect(await status()).toBe(200);
    revokeApiToken(db, users.alice.id, own.id);
    expect(await status()).toBe(404);
  });

  it('shows what a public link is for until it is revoked, and nothing else', async () => {
    const f = await createFixture();
    const other = await createFixture();
    const { path: address } = await json<{ path: string }>(
      'alice',
      'PUT',
      `/api/boards/${f.board}/public-link`,
      { expiresAt: null },
    );
    const token = address.split('/').at(-1)!;
    const urls = (of: Fixture, secret = token) => [
      `/api/public/${secret}/entries/${of.entry}`,
      `/api/public/${secret}/uploads/${of.upload}`,
      `/api/public/${secret}/attachments/${of.attachment}`,
    ];
    const before = aliceData();
    for (const who of ['nobody', 'bob', 'bob:read'] as const) {
      for (const url of urls(f)) expect((await request(who, 'GET', url)).status, url).toBe(200);
      for (const url of [
        ...urls(other),
        ...urls(f, 'x'),
        ...urls(f, f.board),
        `/api/public/${token}/entries/${other.entry}/icon`,
        `/api/public/${token}/entries/${f.board}`,
      ]) {
        const res = await request(who, 'GET', url);
        expect(res.status, url).toBe(404);
        expect(res.text, url).not.toContain('secret');
      }
    }
    const { text } = await request('nobody', 'GET', urls(f)[0]);
    expect(text).toContain('secret text');
    expect(text).not.toMatch(/secret comment|alice/i);

    // The link opens nothing in the rest of the API, and guests on the board do not get to know it
    expect((await request('nobody', 'GET', `/api/boards/${f.board}`)).status).toBe(401);
    expect((await request('nobody', 'GET', `/api/uploads/${f.upload}`)).status).toBe(401);
    await share(f, 'editor', 'editor');
    for (const url of ['/api/boards/tree', `/api/boards/${f.board}`]) {
      expect((await request('editor', 'GET', url)).text, url).not.toContain(token);
    }
    await json('alice', 'DELETE', `/api/boards/${f.board}/members/${users.editor.id}`);
    expect(aliceData()).toBe(before);

    // Votes need the permission of the owner, and tokens do not vote for the account they belong to
    const votes = `/api/public/${token}/entries/${f.entry}/votes`;
    const link = `/api/boards/${f.board}/public-link`;
    await json('alice', 'PUT', `/api/boards/${f.board}/voting`, {
      enabled: true,
      limit: null,
      stackable: false,
    });
    expect((await request('nobody', 'PUT', votes, { count: 1 })).status).toBe(403);
    await json('alice', 'PUT', link, { expiresAt: null, allowVotes: true });
    for (const who of ['nobody', 'alice:read'] as const) {
      expect((await request(who, 'PUT', votes, { count: 1 })).status, who).toBe(200);
    }
    const voters = await json('alice', 'GET', `/api/entries/${f.entry}/votes`);
    expect(voters).toEqual({ voters: [], visitors: { people: 2, votes: 2 } });
    for (const url of [
      `/api/public/${token}/entries/${other.entry}/votes`,
      `/api/public/x/entries/${f.entry}/votes`,
    ]) {
      expect((await request('nobody', 'PUT', url, { count: 1 })).status, url).toBe(404);
    }

    await json('alice', 'DELETE', link);
    for (const url of urls(f)) expect((await request('nobody', 'GET', url)).status).toBe(404);
    expect((await request('nobody', 'PUT', votes, { count: 1 })).status).toBe(404);
    expect((await request('nobody', 'GET', `/api/public/${token}/events`)).status).toBe(404);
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
    const file = path.join(dir, 'uploads', f.upload);
    const before = fs.readFileSync(file);
    const fake = Buffer.from('fake').toString('base64');
    exported.uploads = [{ name: f.upload, data: fake }];
    await json('bob', 'POST', '/api/import', exported);
    expect((await request('bob', 'GET', image)).status).toBe(404);
    expect(fs.readFileSync(file)).toEqual(before);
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
