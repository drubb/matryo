import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUILD_ENTRY = path.join(ROOT, 'build/index.js');

const USER = 'smoke-tester';
const PASS = 'smoke-secure-password';
const SETUP_CODE = 'SMOK-ETES-TCOD';

function findBrowser() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) {
    return process.env.PUPPETEER_EXECUTABLE_PATH;
  }
  const candidates = [
    '/snap/bin/chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chromium/Chrome binary found. Set PUPPETEER_EXECUTABLE_PATH.');
}

async function waitForServer(origin, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/api/auth/status`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server at ${origin} did not become ready within ${timeoutMs}ms`);
}

function startServer(port, dbPath, extraEnv = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [BUILD_ENTRY], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      ORIGIN: origin,
      DATABASE_PATH: dbPath,
      COOKIE_SECURE: 'false',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  server.stdout.on('data', (d) => (logs += d.toString()));
  server.stderr.on('data', (d) => (logs += d.toString()));
  return { server, origin, getLogs: () => logs };
}

function storeSiteIcon(dataDir, origin, content) {
  const iconDir = path.join(dataDir, 'site-icons');
  fs.mkdirSync(iconDir, { recursive: true });
  const name = crypto.createHash('sha256').update(origin).digest('hex');
  fs.writeFileSync(path.join(iconDir, name), content);
}

/** A PNG of random pixels, which has about three bytes for each of them. */
async function noisePng(width, height) {
  const raw = { width, height, channels: 3 };
  const image = await sharp(crypto.randomBytes(width * height * 3), { raw })
    .png()
    .toBuffer();
  return new File([image], 'noise.png', { type: 'image/png' });
}

/** Describes the page when a browser test fails, since nobody can look at it on GitHub. */
let describePage = null;

async function test(name, fn) {
  try {
    await fn();
  } catch (err) {
    console.log(`  ✗ ${name}`);
    if (describePage) console.log(await describePage().catch((e) => e.message));
    throw err;
  }
  console.log(`  ✓ ${name}`);
}

async function runHttpTests() {
  console.log('HTTP integration tests (default BODY_SIZE_LIMIT)');
  const tmpDefault = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-smoke-http-'));
  const srv1 = startServer(4191, path.join(tmpDefault, 'matryo.db'), {
    MATRYO_SETUP_CODE: SETUP_CODE,
  });

  try {
    await waitForServer(srv1.origin);

    await test('unauthenticated page redirects to /login and API returns 401', async () => {
      const pageRes = await fetch(`${srv1.origin}/`, { redirect: 'manual' });
      assert.equal(pageRes.status, 303);
      assert.equal(pageRes.headers.get('location'), '/login');

      const apiRes = await fetch(`${srv1.origin}/api/boards/root`);
      assert.equal(apiRes.status, 401);
    });

    await test('security headers including strict CSP are sent on /login', async () => {
      const res = await fetch(`${srv1.origin}/login`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');

      const csp = res.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("default-src 'self'"), `missing default-src: ${csp}`);
      assert.ok(csp.includes("object-src 'none'"), `missing object-src: ${csp}`);
      const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) || '';
      assert.ok(scriptSrc.includes("'nonce-"), `script-src missing nonce: ${scriptSrc}`);
      assert.ok(
        !scriptSrc.includes("'unsafe-inline'"),
        `script-src must not allow unsafe-inline: ${scriptSrc}`,
      );
      assert.ok(
        !scriptSrc.includes("'unsafe-eval'"),
        `script-src must not allow unsafe-eval: ${scriptSrc}`,
      );
    });

    await test('search engines are told not to index public pages and API responses', async () => {
      for (const path of ['/login', '/invite/unknown', '/reset/unknown', '/api/auth/status']) {
        const res = await fetch(`${srv1.origin}${path}`, { redirect: 'manual' });
        assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow', path);
      }
    });

    await test('everything needed to install the app is available without signing in', async () => {
      const res = await fetch(`${srv1.origin}/manifest.webmanifest`);
      assert.equal(res.status, 200);
      const manifest = await res.json();
      const html = await (await fetch(`${srv1.origin}/login`)).text();
      const touchIcon = /rel="apple-touch-icon" href="([^"]+)"/.exec(html)[1];
      for (const { src, sizes } of [...manifest.icons, { src: touchIcon, sizes: '180x180' }]) {
        const png = Buffer.from(await (await fetch(srv1.origin + src)).arrayBuffer());
        assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
      }
      for (const file of ['/service-worker.js', '/offline.html']) {
        assert.equal((await fetch(srv1.origin + file, { redirect: 'manual' })).status, 200, file);
      }
    });

    await test('first-run setup requires valid setup code and rejects repeat setup', async () => {
      const badCode = await fetch(`${srv1.origin}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv1.origin },
        body: JSON.stringify({ username: USER, password: PASS, setupCode: 'WRONG-CODE' }),
      });
      assert.equal(badCode.status, 403);

      const okRes = await fetch(`${srv1.origin}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv1.origin },
        body: JSON.stringify({ username: USER, password: PASS, setupCode: SETUP_CODE }),
      });
      assert.equal(okRes.status, 201);

      const repeat = await fetch(`${srv1.origin}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv1.origin },
        body: JSON.stringify({ username: 'other', password: PASS, setupCode: SETUP_CODE }),
      });
      assert.equal(repeat.status, 409);
    });

    const loginRes = await fetch(`${srv1.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv1.origin },
      body: JSON.stringify({ username: USER, password: PASS }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.getSetCookie()[0].split(';')[0];
    const cookieHeaders = {
      'Content-Type': 'application/json',
      Origin: srv1.origin,
      Cookie: cookie,
    };

    await test('pages and data are compressed, but live updates are not', async () => {
      const get = async (path, encodings) => {
        const headers = { Cookie: cookie, 'Accept-Encoding': encodings };
        const res = await fetch(srv1.origin + path, { headers });
        assert.equal(res.status, 200, path);
        return res;
      };
      for (const path of ['/', '/__data.json', '/api/boards/root']) {
        for (const encoding of ['br', 'gzip']) {
          const res = await get(path, encoding);
          assert.equal(res.headers.get('content-encoding'), encoding, path);
          assert.match(await res.text(), /To Do/, path);
        }
        assert.equal((await get(path, 'identity')).headers.get('content-encoding'), null, path);
      }
      const stream = await get('/api/events', 'br, gzip');
      assert.equal(stream.headers.get('content-encoding'), null);
      await stream.body.cancel();
    });

    await test('cross-origin mutating requests are rejected with 403', async () => {
      const res = await fetch(`${srv1.origin}/api/boards/root/columns`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          Cookie: cookie,
        },
        body: JSON.stringify({ title: 'Nope' }),
      });
      assert.equal(res.status, 403);
    });

    await test('upload over 512 KB returns 413 under default BODY_SIZE_LIMIT', async () => {
      const fd = new FormData();
      fd.append(
        'file',
        new File([Buffer.alloc(650 * 1024, 0x42)], 'big.png', { type: 'image/png' }),
      );
      const res = await fetch(`${srv1.origin}/api/uploads`, {
        method: 'POST',
        headers: { Origin: srv1.origin, Cookie: cookie },
        body: fd,
      });
      assert.equal(res.status, 413);
    });

    await test('API tokens cannot create tokens, and are limited to what the extension or a script needs', async () => {
      const createToken = async (scope) => {
        const res = await fetch(`${srv1.origin}/api/auth/tokens`, {
          method: 'POST',
          headers: cookieHeaders,
          body: JSON.stringify({ name: scope, scope }),
        });
        assert.equal(res.status, 201);
        return (await res.json()).token;
      };
      const token = await createToken('extension');
      assert.ok(token.startsWith('mtr_'));

      // Not even with the widest scope, and without an Origin header, as scripts send most requests
      const authorization = { Authorization: `Bearer ${await createToken('write')}` };
      const mintWithBearer = await fetch(`${srv1.origin}/api/auth/tokens`, {
        method: 'POST',
        headers: { ...authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'x', scope: 'read' }),
      });
      assert.equal(mintWithBearer.status, 403);
      const file = new FormData();
      file.append('file', await noisePng(8, 8));
      const upload = await fetch(`${srv1.origin}/api/uploads`, {
        method: 'POST',
        // SvelteKit refuses forms from elsewhere, so this one needs the address of the server
        headers: { ...authorization, Origin: srv1.origin },
        body: file,
      });
      assert.equal(upload.status, 201, await upload.text());

      const asExtension = (path, method = 'GET', body = undefined) =>
        fetch(`${srv1.origin}${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            Origin: 'chrome-extension://abcdefghijklmnop',
          },
          body: body && JSON.stringify(body),
        });
      const boardRes = await asExtension('/api/boards/root');
      assert.equal(boardRes.status, 200);
      const columnId = (await boardRes.json()).columns[0].id;
      const extRes = await asExtension(`/api/columns/${columnId}/entries`, 'POST', {
        type: 'link',
        title: 'From Extension',
        url: 'https://extension.example/',
      });
      assert.equal(extRes.status, 201);

      // Everything the extension does not need stays closed to tokens
      for (const [path, method] of [
        ['/api/export', 'GET'],
        ['/api/site-icon?origin=https://example.com', 'GET'],
        ['/api/import', 'POST'],
        ['/api/trash', 'DELETE'],
        [`/api/columns/${columnId}`, 'DELETE'],
        [`/api/entries/${(await extRes.json()).id}`, 'DELETE'],
      ]) {
        assert.equal((await asExtension(path, method)).status, 403, `${method} ${path}`);
      }
    });

    await test('site icons need a login and only private sites are left to the browser', async () => {
      const icon = (origin, headers) =>
        fetch(`${srv1.origin}/api/site-icon?origin=${encodeURIComponent(origin)}`, {
          headers,
          redirect: 'manual',
        });
      assert.equal((await icon('http://127.0.0.1:9')).status, 401);
      assert.equal((await icon('javascript:alert(1)', cookieHeaders)).status, 400);
      const local = await icon('http://127.0.0.1:9/some/page', cookieHeaders);
      assert.equal(local.status, 307);
      assert.equal(local.headers.get('location'), 'http://127.0.0.1:9/favicon.ico');

      // Stored files are checked again when they are read, and SVG is served in a sandbox
      const store = (origin, content) => storeSiteIcon(tmpDefault, origin, content);
      store('http://127.0.0.1:10', '<svg xmlns="http://www.w3.org/2000/svg"/>');
      store('http://127.0.0.1:11', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
      const svg = await icon('http://127.0.0.1:10', cookieHeaders);
      assert.equal(svg.status, 200);
      assert.match(svg.headers.get('content-type'), /^image\/svg\+xml/);
      assert.equal(svg.headers.get('x-content-type-options'), 'nosniff');
      const policy = svg.headers.get('content-security-policy');
      assert.match(policy, /default-src 'none'/);
      assert.match(policy, /sandbox$/);
      assert.equal((await icon('http://127.0.0.1:11', cookieHeaders)).status, 307);

      const html = await (await fetch(`${srv1.origin}/`, { headers: { Cookie: cookie } })).text();
      const sources = [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
      assert.ok(
        sources.some((src) => src.startsWith('/api/site-icon?origin=')),
        'no site icon',
      );
      assert.ok(!sources.some((src) => src.endsWith('/favicon.ico')), 'direct site icon');
    });

    await test('board content is part of the server-rendered HTML', async () => {
      const post = async (path, body, method = 'POST') =>
        (
          await fetch(`${srv1.origin}${path}`, {
            method,
            headers: cookieHeaders,
            body: JSON.stringify(body),
          })
        ).json();
      const board = await (
        await fetch(`${srv1.origin}/api/boards/root`, { headers: cookieHeaders })
      ).json();
      const label = await post('/api/labels', { name: 'Smoke Label', color: 'green' });
      const entryId = board.columns[0].entries[0].id;
      await post(`/api/entries/${entryId}`, { labelIds: [label.id] }, 'PATCH');
      const html = await (await fetch(`${srv1.origin}/`, { headers: { Cookie: cookie } })).text();
      const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
      assert.ok(markup.includes('aria-label="To Do"'), 'column missing in HTML');
      assert.ok(markup.includes('From Extension'), 'entry missing in HTML');
      assert.ok(markup.includes('Smoke Label'), 'label missing in HTML');
      const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
      const settings = await fetch(`${srv1.origin}/settings`, { headers: { Cookie: cookie } });
      assert.equal(new URL(settings.url).pathname, '/settings/appearance');
      assert.ok(
        (await settings.text()).includes(`Matryo ${version}`),
        'version missing in the settings',
      );
    });

    await test('outdated edits are refused with 409, and deleted columns can be restored', async () => {
      const api = async (path, method = 'GET', body = undefined) => {
        const res = await fetch(`${srv1.origin}${path}`, {
          method,
          headers: cookieHeaders,
          body: body && JSON.stringify(body),
        });
        return { status: res.status, data: await res.json() };
      };
      const column = (await api('/api/boards/root')).data.columns[0];
      const entry = column.entries[0];
      const edit = { title: 'Edited', expectedRevision: entry.revision };
      assert.equal((await api(`/api/entries/${entry.id}`, 'PATCH', edit)).status, 200);
      const outdated = { ...edit, title: 'Outdated' };
      assert.equal((await api(`/api/entries/${entry.id}`, 'PATCH', outdated)).status, 409);

      const { trashId } = (await api(`/api/columns/${column.id}`, 'DELETE')).data;
      assert.equal((await api(`/api/entries/${entry.id}`)).status, 404);
      assert.equal((await api(`/api/trash/${trashId}/restore`, 'POST')).status, 200);
      assert.equal((await api(`/api/entries/${entry.id}`)).data.title, 'Edited');
      assert.equal((await api('/api/boards/root')).data.columns[0].id, column.id);
    });

    await test('invited users get their own boards, and reset links work from the shell', async () => {
      const send = async (url, { method = 'POST', headers = {}, body } = {}) => {
        const res = await fetch(`${srv1.origin}${url}`, {
          method,
          headers: { 'Content-Type': 'application/json', Origin: srv1.origin, ...headers },
          body: body && JSON.stringify(body),
        });
        return { res, status: res.status, data: await res.json() };
      };
      const { path: invitePath } = (
        await send('/api/admin/invites', { headers: cookieHeaders, body: { note: 'Guest' } })
      ).data;
      const invitePage = await fetch(`${srv1.origin}${invitePath}`);
      assert.equal(invitePage.status, 200);
      assert.equal(invitePage.headers.get('referrer-policy'), 'no-referrer');
      assert.match(await invitePage.text(), /Create account/);

      const account = { token: invitePath.split('/').at(-1), username: 'guest', password: PASS };
      const joined = await send('/api/auth/invite', { body: account });
      assert.equal(joined.status, 201);
      assert.equal((await send('/api/auth/invite', { body: account })).status, 404);
      const guest = { Cookie: joined.res.headers.getSetCookie()[0].split(';')[0] };

      const tree = await send('/api/boards/tree', { method: 'GET', headers: guest });
      assert.equal(tree.status, 200);
      const search = await send('/api/search?q=Edited', { method: 'GET', headers: guest });
      assert.deepEqual(search.data.results, []);
      const own = await send('/api/search?q=Edited', { method: 'GET', headers: cookieHeaders });
      assert.equal(own.data.results.length, 1);
      const foreign = `/api/entries/${own.data.results[0].id}`;
      assert.equal((await send(foreign, { method: 'GET', headers: guest })).status, 404);
      assert.equal((await send('/api/admin/users', { method: 'GET', headers: guest })).status, 403);

      const output = execFileSync(
        process.execPath,
        [path.join(ROOT, 'scripts/reset-password.mjs'), 'GUEST'],
        {
          env: {
            ...process.env,
            DATABASE_PATH: path.join(tmpDefault, 'matryo.db'),
            ORIGIN: srv1.origin,
          },
          encoding: 'utf8',
        },
      );
      const token = output.trim().split('/reset/')[1];
      const password = 'another-secure-password';
      assert.equal((await send('/api/auth/reset', { body: { token, password } })).status, 200);
      assert.equal((await send('/api/boards/tree', { method: 'GET', headers: guest })).status, 401);
      const login = (pw) => send('/api/auth/login', { body: { username: 'guest', password: pw } });
      assert.equal((await login(PASS)).status, 401);
      assert.equal((await login(password)).status, 200);
    });

    await test('link preview blocks private IP and API rejects invalid entry/column states', async () => {
      const ssrf = await fetch(`${srv1.origin}/api/links/preview`, {
        method: 'POST',
        headers: cookieHeaders,
        body: JSON.stringify({ url: 'http://127.0.0.1:8080/' }),
      });
      assert.equal(ssrf.status, 400);

      const root = await (
        await fetch(`${srv1.origin}/api/boards/root`, { headers: cookieHeaders })
      ).json();
      const firstColId = root.columns[0].id;

      const link = await (
        await fetch(`${srv1.origin}/api/columns/${firstColId}/entries`, {
          method: 'POST',
          headers: cookieHeaders,
          body: JSON.stringify({ type: 'link', title: 'Test', url: 'https://example.com' }),
        })
      ).json();
      const nullUrl = await fetch(`${srv1.origin}/api/entries/${link.id}`, {
        method: 'PATCH',
        headers: cookieHeaders,
        body: JSON.stringify({ url: null }),
      });
      assert.equal(nullUrl.status, 400);

      const badEmbed = await fetch(`${srv1.origin}/api/entries/${link.id}`, {
        method: 'PATCH',
        headers: cookieHeaders,
        body: JSON.stringify({ embedUrl: 'https://evil.example/embed/123456' }),
      });
      assert.equal(badEmbed.status, 400);

      const col = await (
        await fetch(`${srv1.origin}/api/columns/${firstColId}/entries`, {
          method: 'POST',
          headers: cookieHeaders,
          body: JSON.stringify({ type: 'collection', title: 'Grid' }),
        })
      ).json();
      const colDetail = await (
        await fetch(`${srv1.origin}/api/boards/${col.id}`, { headers: cookieHeaders })
      ).json();
      const delHidden = await fetch(`${srv1.origin}/api/columns/${colDetail.columns[0].id}`, {
        method: 'DELETE',
        headers: cookieHeaders,
      });
      assert.equal(delHidden.status, 400);
    });

    await test('FTS5 search API finds cards and links, and export/import round-trips safely', async () => {
      const searchRes = await fetch(`${srv1.origin}/api/search?q=example`, {
        headers: cookieHeaders,
      });
      assert.equal(searchRes.status, 200);
      const searchData = await searchRes.json();
      assert.ok(searchData.results.length >= 1, 'expected FTS5 search hit for example');

      const expRes = await fetch(`${srv1.origin}/api/export`, { headers: cookieHeaders });
      assert.equal(expRes.status, 200);
      assert.ok(expRes.headers.get('content-disposition')?.includes('attachment;'));
      const exported = await expRes.json();
      assert.equal(exported.version, 1);

      const impRes = await fetch(`${srv1.origin}/api/import`, {
        method: 'POST',
        headers: cookieHeaders,
        body: JSON.stringify(exported),
      });
      assert.equal(impRes.status, 200);

      // Oversized import returns 413 with a clear message instead of "Invalid JSON file"
      const bigImport = await fetch(`${srv1.origin}/api/import`, {
        method: 'POST',
        headers: cookieHeaders,
        body: JSON.stringify({ pad: 'x'.repeat(650 * 1024) }),
      });
      assert.equal(bigImport.status, 413);
      const bigBody = await bigImport.json();
      assert.match(bigBody.error, /BODY_SIZE_LIMIT|limit/i);

      // R6 & S1: non-upload/non-import endpoints reject bodies > 1 MB (both Content-Length and chunked)
      const bigLogin = await fetch(`${srv1.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv1.origin },
        body: JSON.stringify({ username: 'a', password: 'x'.repeat(1024 * 1024 + 50) }),
      });
      assert.equal(bigLogin.status, 413);

      const chunkStream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"username":"a","password":"'));
          const chunk = new Uint8Array(256 * 1024).fill(0x78);
          for (let i = 0; i < 6; i++) controller.enqueue(chunk);
          controller.enqueue(new TextEncoder().encode('"}'));
          controller.close();
        },
      });
      try {
        const chunkedLogin = await fetch(`${srv1.origin}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: srv1.origin },
          body: chunkStream,
          duplex: 'half',
        });
        assert.equal(chunkedLogin.status, 413);
      } catch (err) {
        assert.equal(err?.cause?.code, 'ECONNRESET');
      }
    });

    await test('a backup can be restored, and scheduled ones follow without any request', async () => {
      const dbPath = path.join(tmpDefault, 'matryo.db');
      const manual = path.join(tmpDefault, 'manual');
      execFileSync('node', [path.join(ROOT, 'scripts/backup.mjs'), manual], {
        env: { ...process.env, DATABASE_PATH: dbPath },
      });
      const restored = path.join(manual, fs.readdirSync(manual)[0]);
      const backups = path.join(restored, 'backups');
      const list = () => (fs.existsSync(backups) ? fs.readdirSync(backups) : []);
      const start = () =>
        startServer(4193, path.join(restored, 'matryo.db'), { BACKUP_INTERVAL_HOURS: '24' });
      const stop = async ({ server }) => {
        const ended = new Promise((resolve) => server.once('exit', resolve));
        server.kill();
        await ended;
      };

      let srv = start();
      try {
        const deadline = Date.now() + 10_000;
        while (!srv.getLogs().includes('Saved a backup to')) {
          assert.ok(Date.now() < deadline, `no scheduled backup:\n${srv.getLogs()}`);
          await new Promise((r) => setTimeout(r, 50));
        }
        const first = list();
        assert.equal(first.length, 1);
        assert.match(first[0], /^matryo-scheduled-[\dTZ-]+$/);
        assert.ok(fs.existsSync(path.join(backups, first[0], 'matryo.db')));

        await stop(srv);
        srv = start();
        await waitForServer(srv.origin);
        const signIn = await fetch(`${srv.origin}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: srv.origin },
          body: JSON.stringify({ username: USER, password: PASS }),
        });
        assert.equal(signIn.status, 200, 'the restored copy must know the account');
        assert.deepEqual(list(), first, 'a restart must not create another backup');
      } finally {
        srv.server.kill();
      }
    });
  } finally {
    srv1.server.kill();
    fs.rmSync(tmpDefault, { recursive: true, force: true });
  }
}

async function runUploadAndBrowserTests() {
  console.log('\nUpload limit + browser integration tests (BODY_SIZE_LIMIT=11M)');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-smoke-browser-'));
  const startBrowserServer = () =>
    startServer(4192, path.join(tmpDir, 'matryo.db'), {
      BODY_SIZE_LIMIT: '11M',
      MATRYO_USERNAME: USER,
      MATRYO_PASSWORD: PASS,
    });
  let srv = startBrowserServer();

  let browser;
  try {
    await waitForServer(srv.origin);

    const loginRes = await fetch(`${srv.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: srv.origin },
      body: JSON.stringify({ username: USER, password: PASS }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.getSetCookie()[0].split(';')[0];
    const headers = { 'Content-Type': 'application/json', Origin: srv.origin, Cookie: cookie };

    await test('650 KB PNG upload succeeds with BODY_SIZE_LIMIT=11M and sends private Cache-Control', async () => {
      const fd = new FormData();
      const image = await noisePng(500, 450);
      assert.ok(image.size > 650 * 1024);
      fd.append('file', image);
      const upRes = await fetch(`${srv.origin}/api/uploads`, {
        method: 'POST',
        headers: { Origin: srv.origin, Cookie: cookie },
        body: fd,
      });
      assert.equal(upRes.status, 201);
      const { url } = await upRes.json();
      const getRes = await fetch(`${srv.origin}${url}`, { headers: { Cookie: cookie } });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get('cache-control'), 'private, max-age=31536000, immutable');

      const broken = new FormData();
      broken.append('file', new File(['no image'], 'a.png', { type: 'image/png' }));
      const refused = await fetch(`${srv.origin}/api/uploads`, {
        method: 'POST',
        headers: { Origin: srv.origin, Cookie: cookie },
        body: broken,
      });
      assert.equal(refused.status, 400);
      assert.match((await refused.json()).error, /cannot be read/);
    });

    await test('T1 & S1: small chunked login works, oversized chunked login is capped/rejected', async () => {
      const smallStream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              JSON.stringify({ username: USER, password: 'wrong-password' }),
            ),
          );
          controller.close();
        },
      });
      const smallRes = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: smallStream,
        duplex: 'half',
      });
      assert.equal(smallRes.status, 401);

      const bigStream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"username":"a","password":"'));
          const chunk = new Uint8Array(256 * 1024).fill(0x78);
          for (let i = 0; i < 6; i++) controller.enqueue(chunk);
          controller.enqueue(new TextEncoder().encode('"}'));
          controller.close();
        },
      });
      try {
        const bigRes = await fetch(`${srv.origin}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: srv.origin },
          body: bigStream,
          duplex: 'half',
        });
        assert.equal(bigRes.status, 413);
      } catch (err) {
        assert.equal(err?.cause?.code, 'ECONNRESET');
      }
    });

    // Seed cards + nested board for browser checks
    const root = await (await fetch(`${srv.origin}/api/boards/root`, { headers })).json();
    const col1Id = root.columns[0].id;
    const cardA = await (
      await fetch(`${srv.origin}/api/columns/${col1Id}/entries`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          type: 'card',
          title: 'Smoke Test Card',
          description: 'Initial notes.\n\n```mermaid\nflowchart LR\n  A --> B\n```',
        }),
      })
    ).json();
    const subBoard = await (
      await fetch(`${srv.origin}/api/columns/${col1Id}/entries`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ type: 'board', title: 'Disposable Board' }),
      })
    ).json();

    // Seed extra cards so the column overflows vertically for F11 scroll test
    let lastCardId = cardA.id;
    for (let i = 1; i <= 16; i++) {
      const c = await (
        await fetch(`${srv.origin}/api/columns/${col1Id}/entries`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            type: 'card',
            title: `Filler Card ${i}`,
            description: 'Line\nLine',
          }),
        })
      ).json();
      lastCardId = c.id;
    }

    browser = await puppeteer.launch({
      executablePath: findBrowser(),
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--accept-lang=en-US'],
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.setViewport({ width: 1280, height: 800 });
    describePage = async () => ({
      errors: pageErrors,
      ...(await page.evaluate(() => ({
        path: location.pathname,
        dialog: document.querySelector('dialog[open] h1')?.textContent.trim() ?? null,
        focus: document.activeElement?.outerHTML.slice(0, 120),
        main: document.querySelector('main')?.innerText.replace(/\s+/g, ' ').slice(0, 600),
      }))),
    });

    const cspViolations = [];
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.evaluateOnNewDocument(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`);
      });
    });

    const collectCsp = async () => {
      const list = await page.evaluate(() => window.__cspViolations || []);
      for (const v of list) cspViolations.push(v);
    };

    const clickButton = async (target, text) => {
      const button = await target.waitForFunction(
        (text) =>
          [...document.querySelectorAll('dialog[open] button')].find(
            (b) => b.textContent?.trim() === text && !b.disabled,
          ),
        {},
        text,
      );
      await button.click();
    };

    await page.goto(`${srv.origin}/login`, { waitUntil: 'networkidle2' });
    await collectCsp();
    await page.type('#username', USER);
    await page.type('#password', PASS);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle2' }),
      page.click('button[type="submit"]'),
    ]);
    await collectCsp();

    await test('F2 & F3: dirty EntryModal confirms discard on Escape, and Tab leaves MarkdownEditor', async () => {
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) =>
          b.textContent?.includes('Smoke Test Card'),
        );
        btn?.click();
      });
      await page.waitForSelector('dialog[open] #entry-title');
      // Wait for Mermaid diagram render to confirm zero CSP violations
      await page.waitForSelector('.mermaid-block svg', { timeout: 10000 });
      await collectCsp();

      // F3: Tab leaves textarea
      await page.focus('#entry-description');
      await page.keyboard.press('Tab');
      const activeIdAfterTab = await page.evaluate(() => document.activeElement?.id || '');
      assert.notEqual(
        activeIdAfterTab,
        'entry-description',
        'Tab must leave MarkdownEditor textarea',
      );

      // F2 & R3: click Cancel on dirty modal, verify focus moves to Keep editing, and repeated Escape keeps it open
      await page.type('#entry-title', ' (edited)');
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('dialog[open] button')].find(
          (b) => b.textContent?.trim() === 'Cancel',
        );
        btn?.click();
      });
      await new Promise((r) => setTimeout(r, 80));
      const focusedText = await page.evaluate(() => document.activeElement?.textContent?.trim());
      assert.equal(focusedText, 'Keep editing', 'Focus must move to Keep editing button');
      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 80));
      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 80));
      const modalState = await page.evaluate(() => {
        const dlg = document.querySelector('dialog[open]');
        return {
          open: Boolean(dlg),
          hasPrompt: dlg?.textContent?.includes('Discard unsaved changes?') ?? false,
        };
      });
      assert.equal(
        modalState.open,
        true,
        'Dirty dialog must remain open even after repeated Escape',
      );
      assert.equal(modalState.hasPrompt, true, 'Dirty dialog must show discard confirmation');

      // Clicking Discard closes dialog without saving
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('dialog[open] button')].find(
          (b) => b.textContent?.trim() === 'Discard',
        );
        btn?.click();
      });
      await new Promise((r) => setTimeout(r, 80));
      const stillOpen = await page.evaluate(() => Boolean(document.querySelector('dialog[open]')));
      assert.equal(stillOpen, false, 'Clicking Discard should close dialog');
    });

    await test('F11: unrelated change does not re-scroll back to #entry-<id> hash', async () => {
      await page.goto(`${srv.origin}/#entry-${lastCardId}`, { waitUntil: 'networkidle2' });
      await new Promise((r) => setTimeout(r, 350));

      const scrollBeforeReset = await page.evaluate(() => {
        const list = document.querySelector('section[aria-label="To Do"] [role="list"]');
        return list?.scrollTop ?? 0;
      });
      assert.ok(
        scrollBeforeReset > 50,
        `expected initial hash scroll > 50, got ${scrollBeforeReset}`,
      );

      await page.evaluate(() => {
        const list = document.querySelector('section[aria-label="To Do"] [role="list"]');
        if (list) list.scrollTop = 0;
      });
      await new Promise((r) => setTimeout(r, 100));

      // Favorite an unrelated card ("Smoke Test Card") to trigger board data refresh
      await page.evaluate(() => {
        const btn = document.querySelector('button[aria-label="Add Smoke Test Card to favorites"]');
        btn?.click();
      });
      await new Promise((r) => setTimeout(r, 350));

      const scrollAfterFav = await page.evaluate(() => {
        const list = document.querySelector('section[aria-label="To Do"] [role="list"]');
        return list?.scrollTop ?? 0;
      });
      assert.equal(
        scrollAfterFav,
        0,
        `unrelated favorite must not jump scroll back (got ${scrollAfterFav})`,
      );
    });

    const api = async (path, method = 'GET', body = undefined) =>
      (
        await fetch(`${srv.origin}${path}`, {
          method,
          headers,
          body: body && JSON.stringify(body),
        })
      ).json();
    const waitFor = async (description, check) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (await check()) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail(`Timed out waiting until ${description}`);
    };
    const clickText = (text, scope = 'dialog[open]') =>
      page.evaluate(
        (text, scope) => {
          const buttons = [...document.querySelectorAll(`${scope} button`)];
          const hit = buttons.find((b) => b.textContent?.trim() === text);
          if (!hit) throw new Error(`Button "${text}" not found`);
          hit.click();
        },
        text,
        scope,
      );
    /** Chooses something from the menu "More" above a board. */
    const chooseMore = async (title) => {
      await page.click('button[title="More actions"]');
      await page.waitForSelector('[popover]:popover-open[style*="top"]');
      await page.click(`button[title="${title}"]`);
    };
    const openVoting = async (p) => {
      await p.click('button[title="More actions"]');
      await p.waitForSelector('[popover]:popover-open[style*="top"]');
      await p.click('button[title="Set up votes for the entries on this board"]');
      await p.waitForSelector('dialog[open] input[type="checkbox"]');
    };

    // Not with clicks on the links: one that is still opening a page can undo what follows
    const openSettings = (section) =>
      page.goto(`${srv.origin}/settings/${section}`, { waitUntil: 'networkidle2' });
    const col2Id = root.columns[1].id;

    await test('keyboard drag and drop is saved', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Keyboard Card',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.focus('button[aria-label="Drag card Keyboard Card"]');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await waitFor('the card is stored in the third column', async () => {
        const board = await api('/api/boards/root');
        return board.columns[2].entries.some((e) => e.id === card.id);
      });

      await page.focus(`[data-drag-handle="column:${col1Id}"]`);
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await waitFor('the first column is stored in second place', async () => {
        const board = await api('/api/boards/root');
        return board.columns[1].id === col1Id;
      });
      await api(`/api/columns/${col1Id}`, 'PATCH', { position: 0 });
    });

    await test('a sorted board keeps the order set by hand, and entries can still change columns', async () => {
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Sorted',
      });
      const [from, to] = (await api(`/api/boards/${board.id}`)).columns;
      for (const title of ['Cherry', 'Apple', 'Banana']) {
        await api(`/api/columns/${from.id}/entries`, 'POST', { type: 'card', title });
      }
      await api(`/api/columns/${to.id}/entries`, 'POST', { type: 'card', title: 'Zebra' });
      const stored = async () =>
        (await api(`/api/boards/${board.id}`)).columns
          .slice(0, 2)
          .map((c) => c.entries.map((e) => e.title));
      const shown = (id) =>
        page.$$eval(`#col-${id} [data-drag-handle^="entry:"]`, (all) =>
          all.map((el) => el.getAttribute('aria-label').replace('Drag card ', '')),
        );
      const toast = () =>
        page.waitForFunction(() =>
          [...document.querySelectorAll('[role="status"]')].some((el) =>
            el.textContent.includes('This board is sorted (Title)'),
          ),
        );
      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await page.select('select[aria-label="Sort entries"]', 'title');
      assert.deepEqual(await shown(from.id), ['Apple', 'Banana', 'Cherry']);
      await page.reload({ waitUntil: 'networkidle2' });
      assert.deepEqual(await shown(from.id), ['Apple', 'Banana', 'Cherry']);

      await page.focus('button[aria-label="Drag card Apple"]');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowDown');
      await toast();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Enter');
      assert.deepEqual(await stored(), [['Cherry', 'Apple', 'Banana'], ['Zebra']]);
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await shown(to.id), ['Apple', 'Zebra']);
      await page.keyboard.press('Enter');
      await waitFor(
        'the card is stored at the end of the second column',
        async () => (await stored())[1].join() === 'Zebra,Apple',
      );

      // The same with the mouse
      await page.reload({ waitUntil: 'networkidle2' });
      const drop = (title, target) =>
        page.evaluate(
          (title, target) => {
            const dataTransfer = new DataTransfer();
            const handle = document.querySelector(`button[aria-label="Drag card ${title}"]`);
            const { x, y, width, height } = document
              .querySelector(`button[aria-label="Drag card ${target}"]`)
              .closest('[id^="entry-"]')
              .getBoundingClientRect();
            const at = { clientX: x + width / 2, clientY: y + height - 2 };
            const over = document.elementFromPoint(at.clientX, at.clientY);
            const fire = (el, type) =>
              el.dispatchEvent(
                new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...at }),
              );
            fire(handle, 'dragstart');
            fire(over, 'dragover');
            fire(over, 'drop');
            fire(handle, 'dragend');
          },
          title,
          target,
        );
      await drop('Banana', 'Cherry');
      await toast();
      assert.deepEqual((await stored())[0], ['Cherry', 'Banana']);
      await drop('Banana', 'Apple');
      await waitFor(
        'the card is stored at the end again',
        async () => (await stored())[1].join() === 'Zebra,Apple,Banana',
      );
      await page.waitForFunction(
        (id) => document.querySelectorAll(`#col-${id} [data-drag-handle^="entry:"]`).length === 3,
        {},
        to.id,
      );
      assert.deepEqual(await shown(to.id), ['Apple', 'Banana', 'Zebra']);

      await page.select('select[aria-label="Sort entries"]', 'manual');
      assert.deepEqual(await shown(to.id), ['Zebra', 'Apple', 'Banana']);
      await api(`/api/entries/${board.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('a late reload after a keyboard drop does not disturb what comes next', async () => {
      await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Slow Card',
      });
      const columnHandle = `column:${col1Id}`;
      const focusedHandle = () =>
        page.evaluate(() => document.activeElement?.getAttribute('data-drag-handle'));
      let held = [];
      const holdReloads = (request) => {
        if (request.url().includes('__data.json')) held.push(request);
        else void request.continue();
      };
      /** Drops the card, runs `during` before the board reloads, and lets the reload finish. */
      const dropCardThen = async (key, during) => {
        held = [];
        await page.setRequestInterception(true);
        page.on('request', holdReloads);
        await page.focus('button[aria-label="Drag card Slow Card"]');
        for (const k of ['Enter', key, 'Enter']) await page.keyboard.press(k);
        await waitFor('the board starts to reload', () => held.length > 0);
        await during();
        page.off('request', holdReloads);
        await page.setRequestInterception(false);
        for (const request of held) await request.continue();
        await page.waitForFunction(() => document.body.textContent.includes('Dropped Slow Card'));
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r))));
      };
      const columnIndex = async () =>
        (await api('/api/boards/root')).columns.findIndex((c) => c.id === col1Id);

      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await dropCardThen('ArrowRight', () => page.focus(`[data-drag-handle="${columnHandle}"]`));
      assert.equal(await focusedHandle(), columnHandle, 'the focus jumped back to the card');

      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await dropCardThen('ArrowLeft', async () => {
        await page.focus(`[data-drag-handle="${columnHandle}"]`);
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowRight');
      });
      assert.equal(await focusedHandle(), columnHandle, 'the focus left the dragged column');
      await page.keyboard.press('Enter');
      await waitFor(
        'the column is stored in second place',
        async () => (await columnIndex()) === 1,
      );

      await api(`/api/columns/${col1Id}`, 'PATCH', { position: 0 });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await dropCardThen('ArrowRight', async () => {
        await page.focus(`[data-drag-handle="${columnHandle}"]`);
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowRight');
      });
      await page.keyboard.press('Escape');
      const firstColumn = await page.$eval('[data-drag-handle^="column:"]', (el) =>
        el.getAttribute('data-drag-handle'),
      );
      assert.equal(firstColumn, columnHandle, 'cancelling did not move the column back');
      assert.equal(await columnIndex(), 0);
    });

    await test('deleting a card offers undo, and undo restores it', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Undo Card',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.evaluate(() =>
        document.querySelector('button[aria-label="Delete card Undo Card"]').click(),
      );
      await page.waitForFunction(() => document.body.innerText.includes('to the trash'));
      assert.equal((await api('/api/trash')).items.length, 1);
      await clickText('Undo', 'body');
      await page.waitForSelector(`#entry-${card.id}`);
      assert.equal((await api('/api/trash')).items.length, 0);
    });

    await test('cards on private boards can have comments', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Private Notes',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Edit card Private Notes"]');
      await page.waitForSelector('dialog[open] textarea[aria-label="New comment"]');
      assert.equal(await page.$('dialog[open] fieldset label[title$="(guest)"]'), null);
      await page.type('textarea[aria-label="New comment"]', 'Note to self');
      await clickText('Add comment');
      await page.waitForSelector('dialog[open] button[aria-label="Edit comment"]');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await page.waitForFunction(
        (id) => document.getElementById(`entry-${id}`)?.textContent?.includes('1 comment'),
        {},
        card.id,
      );
      const { comments } = await api(`/api/entries/${card.id}/comments`);
      assert.deepEqual(
        comments.map((c) => c.body),
        ['Note to self'],
      );
    });

    await test('files can be attached, downloaded, removed, and exported', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'With files',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Edit card With files"]');
      const input = 'dialog[open] input[data-attachment-input]';
      await page.waitForSelector(input);
      const html = '<script>alert(1)</script>';
      await page.$eval(
        input,
        (el, html) => {
          const transfer = new DataTransfer();
          transfer.items.add(new File([html], 'Bericht ä.html', { type: 'text/html' }));
          transfer.items.add(new File([new Uint8Array(3 * 1024 * 1024)], 'large.bin'));
          transfer.items.add(new File([], 'empty.txt'));
          el.files = transfer.files;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        html,
      );
      await page.waitForSelector('dialog[open] a[download="large.bin"]');
      await page.waitForFunction(() =>
        document
          .querySelector('dialog[open] [role="alert"]')
          ?.textContent.includes('“empty.txt” is empty'),
      );
      // Dropping works anywhere in the dialog
      await page.$eval('dialog[open] #entry-title', (el) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['x'], 'dropped.txt'));
        el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
      });
      await page.waitForSelector('dialog[open] a[download="dropped.txt"]');

      const { attachments } = await api(`/api/entries/${card.id}/attachments`);
      assert.deepEqual(
        attachments.map((a) => [a.name, a.size]),
        [
          ['Bericht ä.html', html.length],
          ['large.bin', 3 * 1024 * 1024],
          ['dropped.txt', 1],
        ],
      );
      const href = `${srv.origin}/api/attachments/${attachments[0].id}`;
      const file = await fetch(href, { headers });
      assert.equal(await file.text(), html);
      assert.equal(file.headers.get('content-type'), 'application/octet-stream');
      assert.equal(
        file.headers.get('content-disposition'),
        `attachment; filename="Bericht _.html"; filename*=UTF-8''Bericht%20%C3%A4.html`,
      );
      assert.match(file.headers.get('content-security-policy'), /sandbox/);
      assert.equal((await fetch(href)).status, 401);

      await page.click('dialog[open] button[aria-label="Remove dropped.txt"]');
      await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Undo');
      assert.equal((await api(`/api/entries/${card.id}`)).attachmentCount, 2);
      await page.keyboard.press('Enter');
      await page.waitForSelector('dialog[open] a[download="dropped.txt"]');
      await page.keyboard.press('Escape');
      await page.waitForFunction(
        (id) => document.getElementById(`entry-${id}`)?.textContent?.includes('3 files'),
        {},
        card.id,
      );

      // Everything comes back from an export
      const zip = await fetch(`${srv.origin}/api/export?format=zip`, { headers });
      assert.equal(zip.headers.get('content-type'), 'application/zip');
      const body = await zip.arrayBuffer();
      await api(`/api/attachments/${attachments[1].id}`, 'DELETE');
      const imported = await fetch(`${srv.origin}/api/import`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/zip' },
        body,
      });
      assert.equal(imported.status, 200, await imported.clone().text());
      assert.equal((await imported.json()).importedFiles, 3);
      const after = await api(`/api/entries/${card.id}/attachments`);
      assert.equal(after.attachments.length, 3);
      const again = await fetch(`${srv.origin}/api/attachments/${after.attachments[0].id}`, {
        headers,
      });
      assert.equal(await again.text(), html);
      const parts = fs.readdirSync(path.join(tmpDir, 'uploads', 'files'));
      assert.deepEqual(
        parts.filter((name) => name.endsWith('.part')),
        [],
      );
      await api(`/api/entries/${card.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('an earlier version of a card can be compared and used again', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Versioned',
        description: 'Kept line\nFirst line',
      });
      await api(`/api/entries/${card.id}`, 'PATCH', { description: 'Kept line\nSecond line' });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Edit card Versioned"]');
      const toggle = 'dialog[open] button[aria-controls$="-list"]';
      await page.waitForSelector(toggle);
      await page.click(toggle);
      await page.waitForSelector('dialog[open] ol li button');
      await page.click('dialog[open] ol li button');
      const changes = await page.$$eval('dialog[open] ol li p', (all) =>
        all.map((p) => p.textContent.trim().replace(/\s+/g, ' ')),
      );
      assert.deepEqual(changes, [
        'Description',
        'Kept line',
        '−Earlier: First line',
        '+Now: Second line',
      ]);
      await clickText('Use this version');
      await page.waitForFunction((s) => document.activeElement?.matches(s), {}, toggle);
      await clickText('Save');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      const saved = await api(`/api/entries/${card.id}`);
      assert.equal(saved.description, 'Kept line\nFirst line');
      await api(`/api/entries/${card.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('a preview image that fails to load survives opening and saving the link', async () => {
      const previewImage = `${srv.origin}/api/uploads/missing.png`;
      const link = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'link',
        title: 'Broken Image',
        url: 'https://example.com/broken-image',
        previewImage,
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click(`#entry-${link.id} button[aria-label="Edit link Broken Image"]`);
      await page.waitForSelector('dialog[open] #entry-title');
      await page.type('#entry-title', ' (edited)');
      await clickText('Save');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      const saved = await api(`/api/entries/${link.id}`);
      assert.equal(saved.title, 'Broken Image (edited)');
      assert.equal(saved.previewImage, previewImage);
    });

    await test('a card shows no empty box for an image that is missing', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Missing Image',
        description: '![](/api/uploads/11111111-1111-4111-8111-111111111111.png) Text',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.$eval(`#entry-${card.id}`, (el) => el.scrollIntoView());
      await page.waitForFunction(
        (sel) => !document.querySelector(sel),
        {},
        `#entry-${card.id} img`,
      );
      await api(`/api/entries/${card.id}`, 'DELETE');
    });

    await test('a card shows the globe when the site icon is invisible', async () => {
      const add = async (origin, path) => {
        storeSiteIcon(
          tmpDir,
          origin,
          `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">${path}</svg>`,
        );
        const body = { type: 'link', title: origin, url: `${origin}/` };
        return (await api(`/api/columns/${col2Id}/entries`, 'POST', body)).id;
      };
      const visible = await add('http://127.0.0.1:12', '<path d="M0 0h32v32H0z"/>');
      const invisible = await add('http://127.0.0.1:13', '');
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      for (const id of [visible, invisible]) {
        await page.$eval(`#entry-${id}`, (el) => el.scrollIntoView());
      }
      await page.waitForSelector(`#entry-${invisible} [title="Website link"]`);
      await page.waitForFunction(
        (sel) => document.querySelector(sel)?.naturalWidth === 32,
        {},
        `#entry-${visible} img`,
      );
      assert.equal(await page.$(`#entry-${invisible} img`), null);
      assert.equal(await page.$(`#entry-${visible} [title="Website link"]`), null);
    });

    await test('metadata fetched for one URL is not saved with another', async () => {
      await page.setRequestInterception(true);
      const answerPreview = (request) => {
        if (!request.url().endsWith('/api/links/preview')) return void request.continue();
        const { url } = JSON.parse(request.postData());
        const isVideo = url.includes('youtube');
        void request.respond({
          contentType: 'application/json',
          body: JSON.stringify({
            url,
            title: isVideo ? 'Video A' : 'Page B',
            description: '',
            previewImage: null,
            siteName: isVideo ? 'YouTube' : 'example.org',
            embedUrl: isVideo ? 'https://www.youtube-nocookie.com/embed/aaaaaaaaaaa?rel=0' : null,
          }),
        });
      };
      page.on('request', answerPreview);
      const urlField = 'input[aria-label="Link URL"]';
      await page.click('button[title="Add entry"]');
      await page.waitForSelector('[aria-label="Entry type"] button[title="Link"]');
      await page.click('[aria-label="Entry type"] button[title="Link"]');
      await page.waitForSelector(urlField);
      await page.type(urlField, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
      await page.click('button[title="Fetch link preview"]');
      const titleIs = (title) =>
        page.waitForFunction(
          (t) => document.querySelector('input[aria-label="Entry title"]').value === t,
          {},
          title,
        );
      await titleIs('Video A');
      await page.focus(urlField);
      await page.evaluate((sel) => document.querySelector(sel).select(), urlField);
      await page.type(urlField, 'https://example.org/b');
      await titleIs('');
      await page.focus('input[aria-label="Entry title"]');
      await page.keyboard.press('Enter');
      let saved;
      await waitFor('the link is saved', async () => {
        const entries = (await api('/api/boards/root')).columns[0].entries;
        saved = entries.find((e) => e.url === 'https://example.org/b');
        return saved;
      });
      assert.equal(saved.title, 'Page B');
      assert.equal(saved.siteName, 'example.org');
      assert.equal(saved.embedUrl, null);
      page.off('request', answerPreview);
      await page.setRequestInterception(false);
    });

    await test('tasks can be ticked in the preview, and a conflicting edit is not overwritten', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Task Card',
        description: '- [ ] one\n- [ ] two',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click(`#entry-${card.id} button[aria-label="Edit card Task Card"]`);
      await page.waitForSelector('dialog[open] input[data-task="1"]');
      await page.click('dialog[open] input[data-task="1"]');
      await page.waitForFunction(() =>
        document.querySelector('#entry-description').value.includes('- [x] two'),
      );
      await api(`/api/entries/${card.id}`, 'PATCH', { title: 'Changed elsewhere' });
      await clickText('Save');
      await page.waitForFunction(() =>
        document.querySelector('dialog[open]')?.innerText.includes('Save my changes anyway'),
      );
      assert.equal((await api(`/api/entries/${card.id}`)).description, '- [ ] one\n- [ ] two');
      await clickText('Save my changes anyway');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      const saved = await api(`/api/entries/${card.id}`);
      assert.equal(saved.description, '- [ ] one\n- [x] two');
      assert.equal(saved.title, 'Changed elsewhere');
    });

    await test('existing labels can be found and assigned, and a card shows all of its labels', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Label Card',
      });
      for (const [name, color] of [
        ['Urgent', 'red'],
        ['Testing', 'teal'],
      ]) {
        await api('/api/labels', 'POST', { name, color });
      }
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click(`#entry-${card.id} button[aria-label="Edit card Label Card"]`);
      const field = 'dialog[open] input[role="combobox"]';
      await page.waitForSelector(field);
      const textsOf = (selector) =>
        page.$$eval(selector, (els) => els.map((el) => el.textContent.trim().replace(/\s+/g, ' ')));
      const assigned = () => textsOf('dialog[open] [aria-label="Assigned labels"] li');

      await page.focus(field);
      assert.deepEqual(await assigned(), [], 'labels that are not assigned must not look assigned');
      assert.deepEqual(await textsOf('[role="option"]'), ['Testing', 'Urgent']);
      await page.type(field, 'tes');
      assert.deepEqual(await textsOf('[role="option"]'), ['Testing', 'Create tes']);
      await page.keyboard.press('Enter');
      await page.click('[role="option"]');
      assert.deepEqual(await assigned(), ['Testing', 'Urgent']);
      await page.type(field, 'Brand new');
      await page.keyboard.press('Enter');
      await waitFor('the new label is assigned', async () => (await assigned()).length === 3);

      // Escape closes the suggestions first, not the dialog
      await page.keyboard.press('Escape');
      assert.ok(await page.$('dialog[open]'));
      await page.click('dialog[open] button[aria-label="Remove label Brand new"]');
      await clickText('Save');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      assert.deepEqual(await textsOf(`#entry-${card.id} .label-chip`), ['Testing', 'Urgent']);
      assert.equal((await api(`/api/entries/${card.id}`)).labelIds.length, 2);
    });

    await test('a board can be shared, viewed, edited, and left, and moves to it are confirmed', async () => {
      const { path: invitePath } = await api('/api/admin/invites', 'POST', { note: 'Guest' });
      const joined = await fetch(`${srv.origin}/api/auth/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({
          token: invitePath.split('/').at(-1),
          username: 'guest',
          displayName: 'Guest Person',
          password: PASS,
        }),
      });
      const guestCookie = joined.headers.getSetCookie()[0].split(';')[0];
      const guestApi = async (url, method = 'GET', body = undefined) => {
        const res = await fetch(`${srv.origin}${url}`, {
          method,
          headers: { ...headers, Cookie: guestCookie },
          body: body && JSON.stringify(body),
        });
        return { status: res.status, data: await res.json() };
      };
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Team Board',
      });
      const teamColumn = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const card = await api(`/api/columns/${teamColumn}/entries`, 'POST', {
        type: 'card',
        title: 'Team Card',
        description: '- [ ] open task',
      });

      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Share with other people"]');
      await page.waitForSelector('select[aria-label="Access for new people"]');
      await page.select('select[aria-label="Access for new people"]', 'viewer');
      await page.click('button[aria-label="Add Guest Person"]');
      const accessSelect = 'select[aria-label="Access of Guest Person"]';
      await page.waitForSelector(accessSelect);

      const context = await browser.createBrowserContext();
      const guest = await context.newPage();
      guest.setDefaultTimeout(10_000);
      guest.on('pageerror', (err) => pageErrors.push(err.message));
      await guest.setViewport({ width: 1280, height: 800 });
      const [name, value] = guestCookie.split('=');
      await guest.setCookie({ name, value, url: srv.origin });
      const guestClick = (text) =>
        guest.evaluate((text) => {
          const buttons = [...document.querySelectorAll('dialog[open] button')];
          buttons.find((b) => b.textContent?.trim() === text).click();
        }, text);
      const isClosed = () => guest.waitForFunction(() => !document.querySelector('dialog[open]'));

      // Viewers can open everything, but find nothing to change it with
      await guest.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await Promise.all([
        guest.waitForFunction((id) => location.pathname === `/boards/${id}`, {}, board.id),
        guest.click(`[aria-label="Shared with me"] a[href="/boards/${board.id}"]`),
      ]);
      await guest.waitForSelector(`#entry-${card.id}`);
      assert.equal(await guest.$('[data-drag-handle$=":' + card.id + '"]'), null);
      assert.equal(await guest.$(`[data-drag-handle="column:${teamColumn}"]`), null);
      assert.equal(await guest.$('button[aria-label="Edit title and description"]'), null);
      assert.equal(await guest.$('button[aria-label="Delete card Team Card"]'), null);
      await guest.click(`#entry-${card.id} button`);
      await guest.waitForSelector('dialog[open] input[type="checkbox"]');
      assert.ok(await guest.$eval('dialog[open] input[type="checkbox"]', (el) => el.disabled));
      assert.equal(await guest.$('dialog[open] #entry-title'), null);
      await guest.keyboard.press('Escape');
      await isClosed();

      // Editors can delete and undo, although the card goes to the trash of the owner
      await page.select(accessSelect, 'editor');
      await guest.waitForSelector('button[aria-label="Delete card Team Card"]');
      await guest.evaluate(() =>
        document.querySelector('button[aria-label="Delete card Team Card"]').click(),
      );
      await guest.waitForFunction(() => document.body.innerText.includes('to the trash'));
      assert.equal((await api('/api/trash')).items[0].deletedBy, 'Guest Person');
      await guest.evaluate(() =>
        [...document.querySelectorAll('button')]
          .find((b) => b.textContent?.trim() === 'Undo')
          .click(),
      );
      await guest.waitForSelector(`#entry-${card.id}`);

      // Moving an own card to the shared board changes its owner, so that has to be confirmed
      const { data: home } = await guestApi('/api/boards/root');
      const { data: own } = await guestApi(`/api/columns/${home.columns[0].id}/entries`, 'POST', {
        type: 'card',
        title: 'Guest Card',
      });
      await guest.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await guest.click('button[aria-label="Edit card Guest Card"]');
      await guest.waitForSelector('#entry-location');
      await guest.select('#entry-location', board.id);
      await guestClick('Save');
      await guest.waitForSelector('dialog[open] button[value="confirm"]');
      await guest.click('dialog[open] button[value="cancel"]');
      await guest.waitForFunction(() => document.body.innerText.includes('Nothing was changed'));
      const cardsOf = async (columnId, detail) =>
        detail.columns.find((c) => c.id === columnId).entries.map((e) => e.id);
      const stored = (await guestApi('/api/boards/root')).data;
      assert.deepEqual(await cardsOf(home.columns[0].id, stored), [own.id]);
      await guestClick('Save');
      await guest.waitForSelector('dialog[open] button[value="confirm"]');
      await guest.click('dialog[open] button[value="confirm"]');
      await isClosed();
      assert.ok((await cardsOf(teamColumn, await api(`/api/boards/${board.id}`))).includes(own.id));

      await guest.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await guest.click('button[aria-label="Show who has access"]');
      await guest.waitForFunction(() =>
        document.querySelector('dialog[open]')?.textContent?.includes('Leave board'),
      );
      await guestClick('Leave board');
      await guest.waitForFunction(() =>
        document.querySelector('dialog[open]')?.textContent?.includes('Leave now'),
      );
      await guestClick('Leave now');
      await guest.waitForFunction(() => location.pathname === '/');
      assert.equal((await guestApi(`/api/boards/${board.id}`)).status, 404);
      await context.close();
    });

    await test('a public link shows a board without an account, with votes and live updates, until it is revoked', async () => {
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Public Board',
      });
      const columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const add = (column, body) => api(`/api/columns/${column}/entries`, 'POST', body);
      const image = new FormData();
      image.append('file', await noisePng(1000, 500));
      const upload = await fetch(`${srv.origin}/api/uploads`, {
        method: 'POST',
        headers: { Origin: srv.origin, Cookie: cookie },
        body: image,
      });
      const { url: imageUrl } = await upload.json();
      for (const [address, type] of [
        [imageUrl, 'image/webp'],
        [`${imageUrl}?thumbnail`, 'image/webp'],
      ]) {
        const res = await fetch(srv.origin + address, { headers: { Cookie: cookie } });
        assert.equal(res.headers.get('content-type'), type);
        assert.match(res.headers.get('cache-control'), /immutable/);
        assert.equal((await fetch(srv.origin + address)).status, 401);
      }
      const card = await add(columnId, {
        type: 'card',
        title: 'Public Card',
        description: `![Noise](${imageUrl})\n\nThe whole text`,
      });
      const attached = await fetch(`${srv.origin}/api/entries/${card.id}/attachments`, {
        method: 'POST',
        headers: { Origin: srv.origin, Cookie: cookie, 'X-File-Name': 'plan.txt' },
        body: 'the plan',
      });
      assert.equal(attached.status, 201);
      await api(`/api/entries/${card.id}/comments`, 'POST', { body: 'An internal comment' });
      await add(columnId, { type: 'link', title: 'Public Link', url: 'https://smoke.invalid/' });
      const inner = await add(columnId, { type: 'collection', title: 'Inner Collection' });
      const innerColumn = (await api(`/api/boards/${inner.id}`)).columns[0].id;
      await add(innerColumn, { type: 'card', title: 'Inner Card' });

      const boardUrl = `${srv.origin}/boards/${board.id}`;
      await page.goto(boardUrl, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Share with other people"]');
      // Home can never be shared
      await page.keyboard.press('Escape');
      await page.goto(srv.origin, { waitUntil: 'networkidle2' });
      assert.equal(await page.$('button[aria-label="Share with other people"]'), null);
      const home = await fetch(`${srv.origin}/api/boards/root/public-link`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ expiresAt: null }),
      });
      assert.equal(home.status, 400);
      await page.goto(boardUrl, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Share with other people"]');
      await clickButton(page, 'Create public link');
      const field = 'dialog[open] input[aria-label="Address of the public link"]';
      await page.waitForSelector(field);
      const address = await page.$eval(field, (el) => el.value);
      assert.match(address, new RegExp(`^${srv.origin}/public/[\\w-]{32}$`));
      // Neither the address nor the link changes with the last day, or when the question is declined
      await page.$eval('dialog[open] input[type="date"]', (el) => {
        el.value = '2999-12-31';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await clickButton(page, 'Save');
      await waitFor('the last day is saved', async () => {
        const { link } = await api(`/api/boards/${board.id}/public-link`);
        return link.expiresAt !== null && address.endsWith(link.path);
      });
      await clickButton(page, 'Revoke public link');
      await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Cancel');
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.activeElement?.textContent.trim() === 'Revoke public link',
      );
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      const publicRow = `section[aria-labelledby$="-public"] a[href="/boards/${board.id}"]`;
      await page.waitForSelector(publicRow);

      const context = await browser.createBrowserContext();
      const visitor = await context.newPage();
      visitor.setDefaultTimeout(10_000);
      visitor.on('pageerror', (err) => pageErrors.push(err.message));
      const failed = [];
      visitor.on('response', (res) => {
        // The site of the link does not exist, so it has no icon
        if (res.status() >= 400 && !res.url().endsWith('/icon')) failed.push(res.url());
      });
      await visitor.evaluateOnNewDocument(() => {
        window.__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`);
        });
      });
      await visitor.setViewport({ width: 1280, height: 800 });
      const res = await visitor.goto(address, { waitUntil: 'networkidle2' });
      assert.equal(res.status(), 200);
      assert.equal(res.headers()['referrer-policy'], 'no-referrer');
      assert.equal(res.headers()['cache-control'], 'no-store');
      assert.match(res.headers()['x-robots-tag'], /noindex/);
      const html = await res.text();
      assert.ok(html.includes('Public Card'));
      assert.ok(!html.includes('internal comment') && !html.includes(USER));
      assert.equal(await visitor.$('[data-drag-handle]'), null);
      const entryButtons = await visitor.$$eval('[id^="entry-"] button', (all) =>
        all.map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()),
      );
      assert.ok(!entryButtons.some((label) => /delete|favorite|vote|edit /i.test(label)));

      // Cards have a small version of the image, and the dialog has the original
      await visitor.waitForFunction(
        (sel) => document.querySelector(sel)?.naturalWidth === 640,
        {},
        `#entry-${card.id} img`,
      );
      // The space for it is there before it loads
      const heights = await visitor.$eval(`#entry-${card.id} img`, (img) => {
        const loaded = img.offsetHeight;
        img.src = 'data:,';
        return [loaded, img.offsetHeight];
      });
      assert.equal(heights[0], heights[1]);
      await visitor.waitForFunction(
        (sel) => !document.querySelector(sel),
        {},
        `#entry-${card.id} img`,
      );
      await visitor.click(`#entry-${card.id} button`);
      await visitor.waitForFunction(() =>
        document.querySelector('dialog[open]')?.innerText.includes('The whole text'),
      );
      await visitor.waitForFunction(
        () => document.querySelector('dialog[open] img')?.naturalWidth === 1000,
      );
      assert.equal(await visitor.$eval('dialog[open] img', (img) => img.loading), 'lazy');
      const download = await visitor.$eval('dialog[open] a[download]', (a) =>
        fetch(a.href).then((r) => r.text()),
      );
      assert.equal(download, 'the plan');
      assert.ok(
        !(await visitor.$eval('dialog[open]', (el) => el.innerText)).includes('internal comment'),
      );
      await visitor.keyboard.press('Escape');
      await visitor.waitForFunction(() => !document.querySelector('dialog[open]'));

      await visitor.click(`#entry-${inner.id} a, #entry-${inner.id} button`);
      await visitor.waitForFunction(
        () => document.querySelector('h1')?.textContent.trim() === 'Inner Collection',
      );
      assert.equal(visitor.url(), `${address}/${inner.id}`);
      assert.ok((await visitor.$eval('main', (el) => el.innerText)).includes('Inner Card'));
      await visitor.click(`main nav a[href$="/${board.id}"]`);
      await visitor.waitForSelector(`#entry-${card.id}`);
      assert.deepEqual(failed, []);

      // Visitors can vote once the owner allows it, and both sides see changes without a reload
      await visitor.evaluate(() => (window.isSamePage = true));
      const voteButton = 'button[aria-label="Vote for Public Card"]';
      assert.equal(await visitor.$(voteButton), null);
      await api(`/api/boards/${board.id}/voting`, 'PUT', {
        enabled: true,
        limit: 2,
        stackable: false,
      });
      // The live update moves the button that is clicked next
      const hasText = (target, selector, text) =>
        target.waitForFunction(
          (selector, text) => document.querySelector(selector)?.innerText.includes(text),
          {},
          selector,
          text,
        );
      await hasText(page, 'main', '2 of 2 votes left');
      await page.click('button[aria-label="Share with other people"]');
      await page.waitForSelector(field);
      await page.click('dialog[open] input[type="checkbox"]');
      await clickButton(page, 'Save');
      await waitFor('votes are allowed', async () => {
        const { link } = await api(`/api/boards/${board.id}/public-link`);
        return link.allowVotes;
      });
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await visitor.waitForSelector(voteButton);
      await hasText(visitor, 'main', '2 of 2 votes left');
      assert.equal((await context.cookies()).length, 0, 'No cookie before the first vote');
      await visitor.hover(`#entry-${card.id}`);
      await visitor.click(voteButton);
      await hasText(visitor, 'main', '1 of 2 votes left');
      await page.waitForSelector(`#entry-${card.id} [title="1 vote"]`);
      const [voterCookie] = await context.cookies();
      assert.equal(voterCookie.httpOnly, true);

      const secondContext = await browser.createBrowserContext();
      const secondVisitor = await secondContext.newPage();
      await secondVisitor.goto(address, { waitUntil: 'networkidle2' });
      await secondVisitor.click(`#entry-${card.id} button`);
      await secondVisitor.waitForSelector('dialog[open] section[aria-labelledby="public-votes"]');
      await clickButton(secondVisitor, 'Vote');
      await visitor.waitForSelector(`#entry-${card.id} [title="2 votes"]`);
      await page.click('button[aria-label="Edit card Public Card"]');
      await hasText(page, 'dialog[open]', '2 visitors');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));

      // The second visitor still has the card open, which shows its new text and then closes
      await api(`/api/entries/${card.id}`, 'PATCH', {
        title: 'Renamed Card',
        description: 'Another text',
      });
      await hasText(secondVisitor, 'dialog[open]', 'Another text');
      await hasText(visitor, `#entry-${card.id}`, 'Renamed Card');
      await api(`/api/entries/${card.id}`, 'DELETE');
      await secondVisitor.waitForFunction(() => !document.querySelector('dialog[open]'));
      await visitor.waitForFunction((id) => !document.getElementById(`entry-${id}`), {}, card.id);
      assert.equal(await visitor.evaluate(() => window.isSamePage), true);

      // After signing in, the vote belongs to the account
      const kept = await add(columnId, { type: 'card', title: 'Kept Card' });
      await secondVisitor.waitForSelector(`#entry-${kept.id}`);
      await secondVisitor.hover(`#entry-${kept.id}`);
      await secondVisitor.click('button[aria-label="Vote for Kept Card"]');
      const readVotes = () => api(`/api/entries/${kept.id}/votes`);
      await waitFor('the vote is saved', async () => (await readVotes()).visitors.people === 1);
      await secondVisitor.goto(`${srv.origin}/login`, { waitUntil: 'networkidle2' });
      await secondVisitor.type('#username', USER);
      await secondVisitor.type('#password', PASS);
      await secondVisitor.click('button[type="submit"]');
      await waitFor('the vote has moved', async () => (await readVotes()).visitors.people === 0);
      assert.deepEqual(
        (await readVotes()).voters.map((v) => v.username),
        [USER],
      );
      await secondContext.close();
      cspViolations.push(...(await visitor.evaluate(() => window.__cspViolations)));

      // The sidebar ends it, and the visitor finds an explanation
      await page.hover(publicRow);
      await page.click('button[aria-label="Revoke public link to Public Board"]');
      await clickButton(page, 'Revoke');
      await page.waitForFunction((row) => !document.querySelector(row), {}, publicRow);
      await hasText(visitor, 'h1', 'This link no longer works');
      const gone = await visitor.goto(address, { waitUntil: 'networkidle2' });
      assert.equal(gone.status(), 404);
      assert.equal(
        await visitor.$eval('h1', (el) => el.textContent.trim()),
        'This link no longer works',
      );
      await context.close();
      await collectCsp();
      await api(`/api/entries/${board.id}`, 'DELETE');
    });

    await test('nothing of a board stays in the browser after signing out', async () => {
      const login = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({ username: 'guest', password: PASS }),
      });
      const cookie = login.headers.getSetCookie()[0].split(';')[0];
      const [name, value] = cookie.split('=');
      const fd = new FormData();
      fd.append('file', await noisePng(8, 8));
      const upload = await fetch(`${srv.origin}/api/uploads`, {
        method: 'POST',
        headers: { Origin: srv.origin, Cookie: cookie },
        body: fd,
      });
      const { url: image } = await upload.json();

      const context = await browser.createBrowserContext();
      const guest = await context.newPage();
      guest.setDefaultTimeout(10_000);
      await guest.setCookie({ name, value, url: srv.origin });
      const home = await guest.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      assert.equal(home.headers()['cache-control'], 'private, no-store');
      const loadImage = () => guest.evaluate(async (url) => (await fetch(url)).status, image);
      assert.equal(await loadImage(), 200);

      // Signs out while the board is only one step back
      await guest.goto(`${srv.origin}/offline.html`);
      const signOut = () => fetch('/api/auth/logout', { method: 'POST' }).then((res) => res.status);
      assert.equal(await guest.evaluate(signOut), 200);
      assert.equal(await loadImage(), 401);
      await guest.goBack({ waitUntil: 'networkidle2' });
      await guest.waitForSelector('#username');
      assert.equal(new URL(guest.url()).pathname, '/login');
      await context.close();
    });

    await test('people on a shared board see changes, comments, and assignments live', async () => {
      const login = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({ username: 'guest', password: PASS }),
      });
      const [name, value] = login.headers.getSetCookie()[0].split(';')[0].split('=');
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Live Board',
      });
      const columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const addCard = (title) =>
        api(`/api/columns/${columnId}/entries`, 'POST', { type: 'card', title });
      const card = await addCard('Live Card');
      const { people } = await api('/api/users');
      const member = `/api/boards/${board.id}/members/${people.find((p) => p.username === 'guest').id}`;
      await api(member, 'PUT', { role: 'editor' });

      const context = await browser.createBrowserContext();
      const guest = await context.newPage();
      guest.setDefaultTimeout(10_000);
      guest.on('pageerror', (err) => pageErrors.push(err.message));
      await guest.setViewport({ width: 1280, height: 800 });
      await guest.setCookie({ name, value, url: srv.origin });
      const url = `${srv.origin}/boards/${board.id}`;
      await Promise.all([page.goto(url), guest.goto(url)]);
      const openCard = async (p) => {
        await p.waitForSelector(`button[aria-label="Edit card Live Card"]`);
        await waitFor('the card opens', async () => {
          await p.click('button[aria-label="Edit card Live Card"]').catch(() => {});
          return p.$('dialog[open] textarea[aria-label="New comment"]');
        });
      };
      const press = (p, text) =>
        p.evaluate((text) => {
          const buttons = [...document.querySelectorAll('dialog[open] button')];
          buttons.find((b) => b.textContent?.trim() === text).click();
        }, text);
      const shows = (p, selector, text) =>
        p.waitForFunction(
          (selector, text) => document.querySelector(selector)?.textContent?.includes(text),
          {},
          selector,
          text,
        );
      const isClosed = (p) => p.waitForFunction(() => !document.querySelector('dialog[open]'));

      // Comments appear in the open card of the other person
      await openCard(page);
      await openCard(guest);
      await guest.type('textarea[aria-label="New comment"]', 'Hello from the guest');
      await press(guest, 'Add comment');
      await shows(page, 'dialog[open]', 'Hello from the guest');

      // Assigning somebody shows up on the board once no dialog is in the way
      await guest.waitForSelector('dialog[open] fieldset label[title$="(guest)"]');
      await guest.click('dialog[open] fieldset label[title$="(guest)"]');
      await press(guest, 'Save');
      await isClosed(guest);
      await shows(guest, `#entry-${card.id}`, 'Guest Person');
      await addCard('While editing');
      await shows(guest, 'main', 'While editing');
      assert.ok(!(await page.$eval('main', (el) => el.textContent.includes('While editing'))));
      await page.type('textarea[aria-label="New comment"]', 'x');
      await page.keyboard.press('Escape');
      await shows(page, 'dialog[open]', 'Discard unsaved changes?');
      await press(page, 'Discard');
      await isClosed(page);
      await shows(page, 'main', 'While editing');
      await shows(page, `#entry-${card.id}`, 'Guest Person');

      // Text that was typed as a comment is sent along when the card is saved
      await openCard(page);
      await page.type('textarea[aria-label="New comment"]', 'Sent with Save');
      await press(page, 'Save');
      await isClosed(page);
      const { comments } = await api(`/api/entries/${card.id}/comments`);
      assert.deepEqual(
        comments.map((c) => c.body),
        ['Hello from the guest', 'Sent with Save'],
      );
      await shows(guest, `#entry-${card.id}`, '2 comments');

      await chooseMore('Show what happened on this board');
      await shows(page, 'dialog[open]', 'commented on');
      await shows(page, 'dialog[open]', 'assigned');
      await page.keyboard.press('Escape');
      await isClosed(page);

      await page.click('button[title="Filter entries"]');
      await page.waitForSelector('select[aria-label="Filter by person"]');
      await page.select('select[aria-label="Filter by person"]', 'none');
      await page.waitForFunction((id) => !document.getElementById(`entry-${id}`), {}, card.id);

      // Without access, the board closes right away
      await api(member, 'DELETE');
      await guest.waitForFunction(() => location.pathname === '/');
      await shows(guest, 'body', 'This board is no longer available');
      assert.equal(await guest.$(`a[href="/boards/${board.id}"]`), null);
      await context.close();
    });

    await test('the inbox tells about assignments, comments, and shared boards', async () => {
      const login = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({ username: 'guest', password: PASS }),
      });
      const [name, value] = login.headers.getSetCookie()[0].split(';')[0].split('=');
      const context = await browser.createBrowserContext();
      const guest = await context.newPage();
      guest.setDefaultTimeout(10_000);
      guest.on('pageerror', (err) => pageErrors.push(err.message));
      await guest.setViewport({ width: 1280, height: 800 });
      await guest.setCookie({ name, value, url: srv.origin });
      await guest.goto(srv.origin, { waitUntil: 'networkidle2' });
      const unread = (p, label) => p.waitForSelector(`header a[aria-label="${label}"]`);
      if (await guest.$('header a[aria-label$="unread"]')) {
        await guest.goto(`${srv.origin}/inbox`, { waitUntil: 'networkidle2' });
        await guest.click('main button');
      }
      await unread(guest, 'Inbox');

      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Inbox Board',
      });
      const columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const card = await api(`/api/columns/${columnId}/entries`, 'POST', {
        type: 'card',
        title: 'Inbox Card',
      });
      const { people } = await api('/api/users');
      const guestId = people.find((p) => p.username === 'guest').id;
      await api(`/api/boards/${board.id}/members/${guestId}`, 'PUT', { role: 'editor' });
      await unread(guest, 'Inbox, 1 unread');

      // The counter also changes while a dialog is open
      await guest.click('button[title="Search with filters"]');
      await guest.waitForSelector('dialog[open]');
      await api(`/api/entries/${card.id}`, 'PATCH', { assigneeIds: [guestId] });
      await unread(guest, 'Inbox, 2 unread');
      await guest.keyboard.press('Escape');
      await guest.waitForFunction(() => !document.querySelector('dialog[open]'));

      await guest.click('header a[href="/inbox"]');
      const items = (count) =>
        guest.waitForFunction(
          (count) =>
            location.pathname === '/inbox' && document.querySelectorAll('main li').length >= count,
          {},
          count,
        );
      await items(2);
      const first = () => guest.$eval('main li', (el) => el.textContent.replace(/\s+/g, ' '));
      assert.match(await first(), /New: .* assigned you Inbox Card/);
      await api(`/api/entries/${card.id}/comments`, 'POST', { body: 'Hello' });
      await items(3);
      assert.match(await first(), /commented Inbox Card/);

      // Opening an item marks it as read
      await guest.focus('main li a');
      await guest.keyboard.press('Enter');
      await guest.waitForSelector(`#entry-${card.id}`);
      await unread(guest, 'Inbox, 2 unread');

      await guest.setViewport({ width: 360, height: 740 });
      await guest.goto(`${srv.origin}/inbox`, { waitUntil: 'networkidle2' });
      const overflow = await guest.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      assert.equal(overflow, 0);
      await guest.click('main button');
      await unread(guest, 'Inbox');
      assert.equal(
        await guest.evaluate(() => document.activeElement?.textContent.trim()),
        'Mark all as read',
      );
      await context.close();
      await api(`/api/entries/${board.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('everyone on a shared board can vote once voting is on, and boards can be sorted by votes', async () => {
      const login = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({ username: 'guest', password: PASS }),
      });
      const [name, value] = login.headers.getSetCookie()[0].split(';')[0].split('=');
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Ideas',
      });
      const columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const [first, second] = [
        await api(`/api/columns/${columnId}/entries`, 'POST', { type: 'card', title: 'First' }),
        await api(`/api/columns/${columnId}/entries`, 'POST', { type: 'card', title: 'Second' }),
      ];
      const url = `${srv.origin}/boards/${board.id}`;
      await page.goto(url, { waitUntil: 'networkidle2' });
      const button = 'button[aria-label="Vote for Second"]';
      assert.equal(await page.$(button), null);
      assert.equal(await page.$('select[aria-label="Sort entries"] option[value="votes"]'), null);

      const { people } = await api('/api/users');
      const member = `/api/boards/${board.id}/members/${people.find((p) => p.username === 'guest').id}`;
      await api(member, 'PUT', { role: 'viewer' });
      const context = await browser.createBrowserContext();
      const guest = await context.newPage();
      guest.setDefaultTimeout(10_000);
      guest.on('pageerror', (err) => pageErrors.push(err.message));
      await guest.setViewport({ width: 1280, height: 800 });
      await guest.setCookie({ name, value, url: srv.origin });
      await guest.goto(url, { waitUntil: 'networkidle2' });
      const shows = (p, id, text) =>
        p.waitForFunction(
          (id, text) => document.getElementById(`entry-${id}`)?.textContent.includes(text),
          {},
          id,
          text,
        );

      // The card moves to the top, and the button keeps the focus
      await page.reload({ waitUntil: 'networkidle2' });
      assert.equal(await page.$(button), null);
      await openVoting(page);
      await page.click('dialog[open] input[type="checkbox"]');
      await page.click('dialog[open] button[type="submit"]');
      await page.waitForSelector(button);
      await page.select('select[aria-label="Sort entries"]', 'votes');
      await page.focus(button);
      await page.keyboard.press('Enter');
      await shows(page, second.id, '1 vote');
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
        'Vote for Second',
      );
      assert.deepEqual(
        await page.$$eval('[id^="entry-"]', (all) => all.map((el) => el.id)),
        [second, first].map((e) => `entry-${e.id}`),
      );
      await shows(guest, second.id, '1 vote');

      // A viewer votes in the dialog, and the other person sees it right away
      await guest.click(`#entry-${second.id} button`);
      await guest.waitForSelector('dialog[open] button[title="Vote for this entry"]');
      await page.click('button[aria-label="Edit card Second"]');
      await page.waitForSelector('dialog[open] button[title="Take back your vote"]');
      await guest.click('dialog[open] button[title="Vote for this entry"]');
      await page.waitForFunction(() => {
        const text = document.querySelector('dialog[open]')?.textContent;
        return text?.includes('Votes (2)') && text.includes('Guest Person');
      });
      await page.click('dialog[open] button[title="Take back your vote"]');
      await page.waitForSelector('dialog[open] button[title="Vote for this entry"]');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await shows(page, second.id, '1 vote');
      assert.equal(await page.$eval(button, (el) => el.getAttribute('aria-pressed')), 'false');
      await api(member, 'DELETE');
      assert.equal((await api(`/api/entries/${second.id}`)).voteCount, 0);
      await context.close();
      await api(`/api/entries/${board.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('votes work on private boards, with a limit and several for one entry', async () => {
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Priorities',
      });
      const columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const [first, second] = [
        await api(`/api/columns/${columnId}/entries`, 'POST', { type: 'card', title: 'First' }),
        await api(`/api/columns/${columnId}/entries`, 'POST', { type: 'card', title: 'Second' }),
      ];
      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await openVoting(page);
      const boxes = () => page.$$('dialog[open] input[type="checkbox"]');
      await (await boxes())[0].click();
      await page.waitForFunction(
        () => document.querySelectorAll('dialog[open] input').length === 2,
      );
      await (await boxes())[1].click();
      await page.waitForSelector('dialog[open] input[type="number"]');
      await (await boxes())[2].click();
      await page.$eval('dialog[open] input[type="number"]', (el) => el.select());
      await page.keyboard.type('3');
      await page.keyboard.press('Enter');
      const counter = (text) =>
        page.waitForFunction(
          (text) =>
            !document.querySelector('dialog[open]') &&
            document.querySelector('main [role="status"]')?.textContent.trim() === text,
          {},
          text,
        );
      await counter('3 of 3 votes left');

      // Quick clicks are all counted, and the one too many is explained
      const add = 'button[aria-label="Add a vote to Second"]';
      await page.focus(add);
      for (let i = 0; i < 4; i++) await page.keyboard.press('Enter');
      await counter('0 of 3 votes left');
      await page.waitForFunction(() =>
        document.body.textContent.includes('You have no votes left on this board'),
      );
      assert.equal(await page.$eval(add, (el) => el.getAttribute('aria-disabled')), 'true');
      const votes = async (id) => (await api(`/api/entries/${id}`)).myVotes;
      const waitForVotes = async (id, count) => {
        for (let i = 0; (await votes(id)) !== count && i < 50; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.equal(await votes(id), count);
      };
      await waitForVotes(second.id, 3);
      await page.focus('button[aria-label="Take back a vote from Second"]');
      await page.keyboard.press('Enter');
      await counter('1 of 3 votes left');
      await waitForVotes(second.id, 2);

      const shown = () => page.$$eval('[id^="entry-"]', (all) => all.map((el) => el.id.slice(6)));
      await page.select('select[aria-label="Sort entries"]', 'votes');
      assert.deepEqual(await shown(), [second.id, first.id]);
      await page.click('button[aria-label="Filter entries"]');
      await page.waitForSelector('select[aria-label="Filter by votes"]');
      await page.select('select[aria-label="Filter by votes"]', 'unvoted');
      assert.deepEqual(await shown(), [first.id]);
      await page.select('select[aria-label="Filter by votes"]', 'voted');
      assert.deepEqual(await shown(), [second.id]);

      await openVoting(page);
      await clickText('Remove all votes');
      await page.waitForSelector('dialog[open] button[value="confirm"]');
      await page.click('dialog[open] button[value="confirm"]');
      await waitForVotes(second.id, 0);
      await counter('3 of 3 votes left');
      await api(`/api/entries/${board.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('Home can be turned into a collection and back', async () => {
      // With an account of its own, since the columns of Home are gone afterwards
      const { path: invitePath } = await api('/api/admin/invites', 'POST', { note: 'Tiles' });
      const joined = await fetch(`${srv.origin}/api/auth/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({
          token: invitePath.split('/').at(-1),
          username: 'tiles',
          password: PASS,
        }),
      });
      const [name, value] = joined.headers.getSetCookie()[0].split(';')[0].split('=');
      const context = await browser.createBrowserContext();
      const tiles = await context.newPage();
      tiles.setDefaultTimeout(10_000);
      tiles.on('pageerror', (err) => pageErrors.push(err.message));
      await tiles.setViewport({ width: 1280, height: 800 });
      await tiles.setCookie({ name, value, url: srv.origin });
      const own = async (url, method = 'GET', body = undefined) => {
        const res = await fetch(`${srv.origin}${url}`, {
          method,
          headers: { ...headers, Cookie: `${name}=${value}` },
          body: body && JSON.stringify(body),
        });
        assert.ok(res.ok, `${method} ${url}: ${res.status}`);
        return res.json();
      };
      const { columns } = await own('/api/boards/root');
      const add = (column, type, title) =>
        own(`/api/columns/${column.id}/entries`, 'POST', { type, title });
      const project = await add(columns[0], 'board', 'Project');
      await add(columns[1], 'card', 'Note');

      const convert = async (label) => {
        await tiles.click('button[title="More actions"]');
        await tiles.waitForSelector('[popover]:popover-open[style*="top"]');
        await tiles.click(`button[title="${label}"]`);
        await tiles.waitForSelector('dialog[open] button[type="submit"]');
        await tiles.click('dialog[open] button[type="submit"]');
        await tiles.waitForFunction(() => !document.querySelector('dialog[open]'));
      };
      const titles = (selector) =>
        tiles.$$eval(`${selector} [id^="entry-"]`, (all) =>
          all.map((el) => el.textContent.match(/Project|Note/)?.[0]),
        );
      await tiles.goto(srv.origin, { waitUntil: 'networkidle2' });
      await convert('Convert board to collection');
      await tiles.waitForSelector('[role="list"][aria-label="Home entries"]');
      assert.deepEqual(await titles('[aria-label="Home entries"]'), ['Project', 'Note']);
      assert.equal(await tiles.$('section[id^="col-"]'), null);

      // The board stays in the sidebar and leads back to Home
      await Promise.all([
        tiles.waitForFunction((id) => location.pathname === `/boards/${id}`, {}, project.id),
        tiles.click(`a[href="/boards/${project.id}"]`),
      ]);
      await Promise.all([
        tiles.waitForFunction(() => location.pathname === '/'),
        tiles.click('nav[aria-label="Breadcrumb"] a[href="/"]'),
      ]);
      await tiles.waitForSelector('[role="list"][aria-label="Home entries"]');
      await convert('Convert collection to board');
      await tiles.waitForSelector('section[id^="col-"]');
      assert.deepEqual(await titles('section[id^="col-"]'), ['Project', 'Note']);
      await context.close();
    });

    await test('templates can be made available to everyone and taken back', async () => {
      const login = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({ username: 'guest', password: PASS }),
      });
      const [name, value] = login.headers.getSetCookie()[0].split(';')[0].split('=');
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Workflow',
      });
      const context = await browser.createBrowserContext();
      const guest = await context.newPage();
      guest.setDefaultTimeout(10_000);
      guest.on('pageerror', (err) => pageErrors.push(err.message));
      await guest.setViewport({ width: 1280, height: 800 });
      await guest.setCookie({ name, value, url: srv.origin });
      await guest.goto(srv.origin, { waitUntil: 'networkidle2' });
      const offered = (p, isOffered) =>
        p.waitForFunction(
          (isOffered) =>
            [...document.querySelectorAll('select[aria-label="Board template"] optgroup option')]
              .map((o) => o.textContent)
              .some((t) => t.startsWith('Workflow by ')) === isOffered,
          {},
          isOffered,
        );
      await guest.click('button[title="Add entry"]');
      await guest.click('button[aria-pressed][title="Board"]');
      await guest.waitForSelector('select[aria-label="Board template"]');

      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await chooseMore('Save board as template');
      await page.waitForSelector('dialog[open] input[aria-describedby="template-shared-hint"]');
      await page.click('dialog[open] input[aria-describedby="template-shared-hint"]');
      await page.click('dialog[open] button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await offered(guest, true);

      // Others can see it in the list, but neither change nor delete it
      await guest.click('button[title="Manage board templates"]');
      await guest.waitForFunction(() =>
        document.querySelector('dialog[open]')?.textContent?.includes('Made available by'),
      );
      assert.equal(await guest.$('button[aria-label="Delete template Workflow"]'), null);
      assert.equal(await guest.$('button[aria-label="Edit template Workflow"]'), null);
      await guest.keyboard.press('Escape');
      await guest.waitForFunction(() => !document.querySelector('dialog[open]'));

      await page.click('button[title="Manage board templates"]');
      await page.waitForSelector('dialog[open] input[type="checkbox"]:checked');
      await page.click('dialog[open] input[type="checkbox"]:checked');
      await offered(guest, false);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await context.close();
    });

    await test('templates can be created without a board', async () => {
      await page.goto(srv.origin, { waitUntil: 'networkidle2' });
      await page.click('button[title="Manage board templates"]');
      const openEditor = async () => {
        await page.$$eval('dialog[open] button', (buttons) =>
          buttons.find((b) => b.textContent.trim() === 'New template').click(),
        );
        await page.waitForFunction(() =>
          document.activeElement?.matches('dialog[open] form input[required]'),
        );
      };
      const isClosed = () =>
        page.waitForFunction(
          () => !document.querySelector('input[aria-label="Title of column 1"]'),
        );
      // Without any input, there is nothing to ask about
      await openEditor();
      await page.keyboard.press('Escape');
      await isClosed();
      await openEditor();
      await page.keyboard.type('Blog');
      await page.type('input[aria-label="Title of column 1"]', 'Ideas');
      await page.click('dialog[open] button[data-action="add"]');
      await page.waitForFunction(() => document.activeElement?.ariaLabel === 'Title of column 2');
      await page.keyboard.type('Live');
      await page.keyboard.press('Enter');
      await isClosed();
      await page.waitForSelector('button[aria-label="Edit template Blog"]');
      const created = (await api('/api/templates')).templates.find((t) => t.name === 'Blog');
      assert.deepEqual(created.columns, ['Ideas', 'Live']);
      await api(`/api/templates/${created.id}`, 'DELETE');
    });

    await test('templates can be edited', async () => {
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Steps',
      });
      const [column] = (await api(`/api/boards/${board.id}`)).columns;
      await api(`/api/columns/${column.id}/entries`, 'POST', { type: 'card', title: 'First' });
      const template = await api('/api/templates', 'POST', {
        boardId: board.id,
        name: 'Steps',
        includeEntries: true,
      });
      const columns = async () =>
        (await api(`/api/templates/${template.id}`)).columns.map((c) => [c.title, c.entryCount]);
      const before = await columns();
      assert.deepEqual(before, [
        ['To Do', 1],
        ['In Progress', 0],
        ['Done', 0],
      ]);

      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await page.click('button[title="Manage board templates"]');
      const openEditor = async () => {
        await page.click('button[aria-label="Edit template Steps"]');
        await page.waitForSelector('input[aria-label="Title of column 1"]');
      };
      const focused = () => page.evaluate(() => document.activeElement?.ariaLabel);
      await openEditor();
      // With the keyboard, so the focus has to stay on a button that works
      await page.focus('button[aria-label="Move To Do down"]');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.activeElement?.ariaLabel === 'Move To Do up',
        undefined,
      );
      await page.focus('button[aria-label="Remove In Progress"]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement?.ariaLabel === 'Remove Done');
      await page.click('dialog[open] button[data-action="add"]');
      await page.waitForFunction(() => document.activeElement?.ariaLabel === 'Title of column 3');
      await page.keyboard.type('Later');

      // Changes are not lost by accident
      await page.keyboard.press('Escape');
      await page.waitForFunction(() =>
        document.activeElement?.textContent.includes('Keep editing'),
      );
      await page.keyboard.press('Enter');
      assert.deepEqual(await columns(), before);
      await page.click('dialog[open] button[type="submit"]');
      await page.waitForFunction(
        () => !document.querySelector('input[aria-label="Title of column 1"]'),
      );
      assert.deepEqual(await columns(), [
        ['Done', 0],
        ['To Do', 1],
        ['Later', 0],
      ]);
      assert.equal(await focused(), 'Edit template Steps');

      // Entries are removed only after a warning
      await openEditor();
      await page.click('button[aria-label="Remove To Do"]');
      await page.waitForFunction(() =>
        document
          .querySelector('dialog[open] form [role="status"]')
          ?.textContent.includes('removes 1 entry'),
      );
      await page.click('dialog[open] form button[aria-label="Close dialog"]');
      await page.waitForFunction(() =>
        document.activeElement?.textContent.includes('Keep editing'),
      );
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => !document.querySelector('input[aria-label="Title of column 1"]'),
      );
      assert.equal((await columns()).length, 3);
      assert.equal((await api(`/api/boards/${board.id}`)).columns.length, 3);
      await api(`/api/templates/${template.id}`, 'DELETE');
      await api(`/api/entries/${board.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('entries can be duplicated, and templates can contain entries', async () => {
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Recurring',
      });
      const [column] = (await api(`/api/boards/${board.id}`)).columns;
      const card = await api(`/api/columns/${column.id}/entries`, 'POST', {
        type: 'card',
        title: 'Checklist',
        description: '- [x] one\n- [ ] two',
      });
      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Edit card Checklist"]');
      await page.waitForSelector('dialog[open] button[title="Add a copy of this card"]');
      await page.click('dialog[open] button[title="Add a copy of this card"]');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await page.waitForSelector('button[aria-label="Edit card Checklist (copy)"]');
      const [first] = (await api(`/api/boards/${board.id}`)).columns;
      assert.deepEqual(
        first.entries.map((e) => e.title),
        ['Checklist', 'Checklist (copy)'],
      );

      await chooseMore('Save board as template');
      const include = 'dialog[open] input[aria-describedby="template-entries-hint"]';
      await page.waitForSelector(include);
      await page.click(include);
      await page.click('dialog[open] button[type="submit"]');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await api(`/api/entries/${card.id}`, 'DELETE');

      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await page.click('button[title="Add entry"]');
      await page.click('button[aria-pressed][title="Board"]');
      const option = await page.waitForFunction(() =>
        [...document.querySelectorAll('select[aria-label="Board template"] option')].find((o) =>
          o.textContent.trim().replace(/\s+/g, ' ').startsWith('Recurring (3 columns, 2 entries)'),
        ),
      );
      await page.select(
        'select[aria-label="Board template"]',
        await option.evaluate((el) => el.value),
      );
      await page.type('main form [aria-label="Entry title"]', 'From template');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() =>
        document.querySelector('main')?.textContent.includes('From template'),
      );
      const created = (await api(`/api/boards/${board.id}`)).columns
        .flatMap((c) => c.entries)
        .find((e) => e.title === 'From template');
      const [copied] = (await api(`/api/boards/${created.id}`)).columns;
      assert.deepEqual(
        copied.entries.map((e) => [e.title, e.description]),
        [
          ['Checklist', '- [ ] one\n- [ ] two'],
          ['Checklist (copy)', '- [ ] one\n- [ ] two'],
        ],
      );
      for (const { id } of (await api('/api/templates')).templates.filter((t) => t.entryCount)) {
        await api(`/api/templates/${id}`, 'DELETE');
      }
      await api(`/api/entries/${board.id}`, 'DELETE');
      await api('/api/trash', 'DELETE');
    });

    await test('API tokens can be created, used, and revoked in the settings', async () => {
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await openSettings('tokens');
      const create = async (name, scope) => {
        await page.waitForSelector('#api-token-name');
        await page.type('#api-token-name', name);
        await page.select('#api-token-scope', scope);
        await clickText('Create token', 'main');
        await page.waitForSelector(`button[aria-label="Revoke token ${name}"]`);
        return page.$eval('#created-api-token', (el) => el.value);
      };
      const status = async (token) =>
        (
          await fetch(`${srv.origin}/api/search?q=x`, {
            headers: { Authorization: `Bearer ${token}` },
          })
        ).status;
      const chrome = await create('Chrome', 'extension');
      const script = await create('Script', 'read');
      assert.deepEqual([await status(chrome), await status(script)], [403, 200]);

      await page.click('button[aria-label="Revoke token Script"]');
      await clickText('Revoke', 'main');
      await page.waitForFunction(
        () => !document.querySelector('button[aria-label="Revoke token Script"]'),
      );
      assert.equal(await page.$('#created-api-token'), null);
      assert.deepEqual([await status(chrome), await status(script)], [403, 401]);

      // Without a saved copy, a token is lost after leaving the page
      await create('Once', 'write');
      await page.click('nav a[href="/settings/import-export"]');
      await page.waitForSelector('nav a[href="/settings/import-export"][aria-current="page"]');
      await page.click('nav a[href="/settings/tokens"]');
      await page.waitForSelector('button[aria-label="Revoke token Once"]');
      assert.equal(await page.$('#created-api-token'), null);
    });

    await test('the appearance is saved right away, and only admins can manage users', async () => {
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('header a[title="Open settings"]');
      await page.waitForSelector('nav a[href="/settings/appearance"][aria-current="page"]');
      await page.click('label:has(input[name="card-layout"][value="minimal"])');
      await waitFor(
        'the layout is saved',
        async () => (await api('/api/settings')).cardLayout === 'minimal',
      );
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      assert.equal(
        await page.evaluate(() => document.documentElement.dataset.cardLayout),
        'minimal',
      );
      await api('/api/settings', 'PATCH', { cardLayout: 'standard' });

      const signIn = await fetch(`${srv.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: srv.origin },
        body: JSON.stringify({ username: 'guest', password: PASS }),
      });
      const guestCookie = signIn.headers.getSetCookie()[0].split(';')[0];
      const users = (Cookie) =>
        fetch(`${srv.origin}/settings/users`, { headers: { Cookie }, redirect: 'manual' });
      assert.equal((await users(cookie)).status, 200);
      const refused = await users(guestCookie);
      assert.deepEqual([refused.status, refused.headers.get('location')], [303, '/settings']);
    });

    await test('a card shows three labels at most, and small screens can reach the entries', async () => {
      const board = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'board',
        title: 'Small Screen',
      });
      const columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      const card = await api(`/api/columns/${columnId}/entries`, 'POST', {
        type: 'card',
        title: 'Labeled',
      });
      const labels = [];
      for (let i = 1; i <= 25; i++) {
        labels.push(await api('/api/labels', 'POST', { name: `Small ${i}`, color: 'blue' }));
      }
      await api(`/api/entries/${card.id}`, 'PATCH', { labelIds: labels.map((l) => l.id) });
      const viewport = page.viewport();
      for (const size of [
        { width: 390, height: 844 },
        { width: 844, height: 390 },
      ]) {
        await page.setViewport(size);
        await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
        assert.deepEqual(
          await page.$eval(`#entry-${card.id}`, (el) => [
            el.querySelectorAll('.label-chip').length,
            el.textContent.includes('+22'),
          ]),
          [3, true],
        );
        await page.click('button[title="Filter entries"]');
        await page.click('button[title="Filter by labels"]');
        await page.waitForSelector('[popover]:popover-open[style*="top"]');
        await page.click('button[title="Filter by label Small 1"]');
        await page.keyboard.press('Escape');
        await page.waitForSelector('button[aria-label="Stop filtering by label Small 1"]');
        const height = await page.$eval(`#entry-${card.id}`, (el) => {
          el.scrollIntoView({ block: 'center' });
          const { top, bottom } = el.getBoundingClientRect();
          return Math.min(bottom, innerHeight) - Math.max(top, 0);
        });
        assert.ok(height > 60, `only ${height}px of the card can be seen at ${size.width}px`);
      }
      await page.setViewport(viewport);
      for (const { id } of labels) await api(`/api/labels/${id}`, 'DELETE');
      await api(`/api/entries/${board.id}`, 'DELETE');
    });

    await test('a long path is shortened, and a menu has the rest of it', async () => {
      const ids = [];
      let columnId = col2Id;
      for (const title of ['Deep 1', 'Deep 2', 'Deep 3']) {
        const board = await api(`/api/columns/${columnId}/entries`, 'POST', {
          type: 'board',
          title,
        });
        ids.push(board.id);
        columnId = (await api(`/api/boards/${board.id}`)).columns[0].id;
      }
      await page.goto(`${srv.origin}/boards/${ids[2]}`, { waitUntil: 'networkidle2' });
      const path = () =>
        page.$$eval('nav[aria-label="Breadcrumb"] > ol > li > a', (all) =>
          all.map((a) => a.textContent.trim()),
        );
      assert.deepEqual((await path()).slice(0, 2), ['Home', 'Deep 2']);
      await page.click('button[title="Show the whole path"]');
      await page.waitForSelector('[popover]:popover-open[style*="top"]');
      await page.click(`[popover] a[href="/boards/${ids[0]}"]`);
      await page.waitForFunction(
        () => document.querySelector('main h1')?.textContent.trim() === 'Deep 1',
      );
      assert.equal(await page.$(':popover-open'), null);
      assert.equal((await path()).length, 2);
      await api(`/api/entries/${ids[0]}`, 'DELETE');
    });

    await test('calendar apps can subscribe to due dates', async () => {
      const card = await api(`/api/columns/${col1Id}/entries`, 'POST', {
        type: 'card',
        title: 'Dentist, 9:30',
      });
      await api(`/api/entries/${card.id}`, 'PATCH', { dueDate: '2030-05-31' });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await openSettings('tokens');
      await page.waitForSelector('#api-token-name');
      await page.type('#api-token-name', 'Phone');
      await page.select('#api-token-scope', 'calendar');
      await page.click('form:has(#api-token-name) button[type="submit"]');
      await page.waitForSelector('#created-api-token');
      const address = () => page.$eval('#created-api-token', (el) => el.value);
      const url = await address();
      const res = await fetch(url);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
      const text = await res.text();
      assert.match(text, /DTSTART;VALUE=DATE:20300531\r\nDTEND;VALUE=DATE:20300601\r\n/);
      assert.ok(text.includes('SUMMARY:Dentist\\, 9:30\r\n'), text);
      assert.ok(text.includes(`${srv.origin}/#entry-${card.id}`.slice(0, 40)));

      // The choice is part of the address, and only offered if there is anyone to share with
      await page.click('::-p-xpath(//main//label[contains(., "only include what")]/input)');
      assert.equal(await address(), `${url}?shared=assigned`);
      assert.equal((await fetch(await address())).status, 200);

      await page.click('button[aria-label="Revoke token Phone"]');
      await clickText('Revoke', 'main');
      await page.waitForFunction(() => !document.querySelector('#created-api-token'));
      assert.equal((await fetch(url)).status, 404);
      await collectCsp();
      await api(`/api/entries/${card.id}`, 'DELETE');
    });

    await test('assistants connect to the MCP server with a token', async () => {
      const { id, token } = await api('/api/auth/tokens', 'POST', { name: 'MCP', scope: 'read' });
      const send = (method, params) =>
        fetch(`${srv.origin}/api/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
      const hello = await (await send('initialize', { protocolVersion: '2025-11-25' })).json();
      assert.equal(hello.result.serverInfo.name, 'matryo');
      const call = (name) => send('tools/call', { name }).then((res) => res.json());
      const { boards } = JSON.parse((await call('list_boards')).result.content[0].text);
      assert.ok(boards.some((board) => board.id === subBoard.id));
      assert.match((await call('create_entry')).error.message, /Unknown tool/);
      await api(`/api/auth/tokens/${id}`, 'DELETE');
      assert.equal((await send('ping')).status, 401);
    });

    await test('entries on private boards can be assigned to yourself', async () => {
      const card = await api(`/api/columns/${col2Id}/entries`, 'POST', {
        type: 'card',
        title: 'Own task',
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Edit card Own task"]');
      await page.waitForSelector(`dialog[open] fieldset label[title="${USER}"] input`);
      await page.click(`dialog[open] fieldset label[title="${USER}"] input`);
      await clickText('Save');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await page.click('aside a[href="/my-work"]');
      await page.waitForSelector(`[aria-labelledby="work-undated"] a[href="/#entry-${card.id}"]`);
    });

    await test('the search dialog finds comments and combines filters', async () => {
      const { columns } = await api(`/api/boards/${subBoard.id}`);
      const add = (title) =>
        api(`/api/columns/${columns[0].id}/entries`, 'POST', { type: 'card', title });
      const [commented, labeled] = [await add('Commented card'), await add('Labeled card')];
      const comment = await api(`/api/entries/${commented.id}/comments`, 'POST', {
        body: 'Mentions a zeppelin',
      });
      const label = await api('/api/labels', 'POST', { name: 'Airships', color: 'blue' });
      await api(`/api/entries/${labeled.id}`, 'PATCH', {
        labelIds: [label.id],
        dueDate: '2020-01-31',
      });

      const shows = (...titles) =>
        page.waitForFunction(
          (expected) => {
            const hits = [...document.querySelectorAll('dialog[open] ul[aria-label="Results"] a')];
            return (
              hits.length === expected.length &&
              hits.every((el, i) => el.textContent.includes(expected[i]))
            );
          },
          {},
          titles,
        );
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      // Carries over what is in the field of the sidebar
      await page.type('aside input[type="search"]', 'zeppelin');
      await page.click('aside button[aria-label="Search with filters"]');
      await shows('Commented card');
      const text = await page.$eval('dialog[open] ul[aria-label="Results"]', (el) => el.innerText);
      assert.match(text, /Comment: Mentions a zeppelin/);

      // Filters work without a term
      await page.click('dialog[open] input[type="search"]', { count: 3 });
      await page.keyboard.press('Backspace');
      await page.click('dialog[open] button[title="Filter by label Airships"]');
      await shows('Labeled card');
      await page.select('dialog[open] select[aria-label="Due date"]', 'none');
      await page.waitForFunction(() =>
        document.querySelector('dialog[open] [role="status"]').textContent.includes('Nothing'),
      );
      await page.select('dialog[open] select[aria-label="Due date"]', 'overdue');
      await shows('Labeled card');

      // Down to the first result and back, then open it
      await page.focus('dialog[open] input[type="search"]');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await page.waitForSelector(`#entry-${labeled.id}`);
      assert.equal(await page.$('dialog[open]'), null);
      assert.equal(new URL(page.url()).pathname, `/boards/${subBoard.id}`);
      await collectCsp();
      await api(`/api/entries/${commented.id}/comments/${comment.id}`, 'DELETE');
      assert.deepEqual((await api('/api/search?q=zeppelin')).results, []);
      await api(`/api/labels/${label.id}`, 'DELETE');
    });

    await test('keyboard shortcuts work on boards, but not in fields and dialogs', async () => {
      const press = async (key, modifier) => {
        if (modifier) await page.keyboard.down(modifier);
        await page.keyboard.press(key);
        if (modifier) await page.keyboard.up(modifier);
      };
      const dialogTitle = () =>
        page.evaluate(() => document.querySelector('dialog[open] h1')?.textContent.trim() ?? null);
      const waitForDialog = (title) =>
        page.waitForFunction(
          (text) =>
            (document.querySelector('dialog[open] h1')?.textContent.trim() ?? null) === text,
          {},
          title,
        );
      const activeLabel = () =>
        page.evaluate(() => document.activeElement.getAttribute('aria-label'));

      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await press('k', 'Control');
      await waitForDialog('Search');
      assert.equal(await activeLabel(), 'Search titles, text, links, and comments');
      await page.keyboard.type('n?/');
      assert.equal(await dialogTitle(), 'Search');
      await press('Escape'); // Clears the field first
      if (await dialogTitle()) await press('Escape');
      await waitForDialog(null);

      await press('f');
      await page.waitForFunction(
        () => document.activeElement.getAttribute('aria-label') === 'Filter entries by text',
      );
      await page.keyboard.type('n');
      assert.equal(
        await page.$eval('[aria-label="Filter entries by text"]', (el) => el.value),
        'n',
      );
      await page.evaluate(() => document.activeElement.blur());

      // In the column that has the focus, otherwise in the first one
      const formColumn = () =>
        page.evaluate(() =>
          document.activeElement.closest('section[id^="col-"]')?.id.replace('col-', ''),
        );
      await press('n');
      await page.waitForSelector('form input[data-new-entry]');
      assert.equal(await formColumn(), col1Id);
      assert.equal(await page.$eval('form input[data-new-entry]', (el) => el.value), '');
      await page.focus(`#col-${col2Id} button`);
      await press('n');
      await page.waitForSelector(`#col-${col2Id} form input[data-new-entry]`);
      assert.equal(await formColumn(), col2Id);

      // The list of shortcuts, from the settings and with a key
      await openSettings('appearance');
      await clickText('Shortcuts', 'main');
      await waitForDialog('Keyboard shortcuts');
      assert.ok(await page.evaluate(() => document.activeElement.closest('dialog[open]')));
      const reloaded = page.waitForResponse((res) => res.url().includes('__data.json'));
      await page.click('dialog[open] input[type="checkbox"]');
      await (await reloaded).text();
      await new Promise((r) => setTimeout(r, 200));
      assert.equal((await api('/api/settings')).singleKeyShortcuts, false);
      await press('Escape');
      await waitForDialog(null);
      await page.evaluate(() => document.activeElement.blur());
      await press('?');
      await press('k', 'Control');
      await waitForDialog('Search');
      await press('Escape');
      await waitForDialog(null);

      await api('/api/settings', 'PATCH', { singleKeyShortcuts: true });
      await page.goto(`${srv.origin}/my-work`, { waitUntil: 'networkidle2' });
      await press('?');
      await waitForDialog('Keyboard shortcuts');
      await collectCsp();
    });

    await test('several entries can be selected and changed at once', async () => {
      const { columns } = await api(`/api/boards/${subBoard.id}`);
      const add = (title) =>
        api(`/api/columns/${columns[0].id}/entries`, 'POST', { type: 'card', title });
      const cards = [await add('Bulk one'), await add('Bulk two'), await add('Bulk three')];
      const label = await api('/api/labels', 'POST', { name: 'Bulk label', color: 'green' });
      const titlesIn = async (index) =>
        (await api(`/api/boards/${subBoard.id}`)).columns[index].entries
          .map((e) => e.title)
          .filter((title) => title.startsWith('Bulk'));
      const bar = '[aria-label="Selected entries"]';
      const isClosed = () =>
        page.waitForFunction(() => !document.querySelector('dialog[open], [aria-busy="true"]'));
      const status = (text) =>
        page.waitForFunction(
          (bar, text) =>
            document.querySelector(`${bar} [role="status"]`)?.textContent.trim() === text,
          {},
          bar,
          text,
        );
      const waitForTitles = (index, titles) =>
        waitFor(
          `column ${index} has ${titles.join(', ')}`,
          async () => (await titlesIn(index)).join() === titles.join(),
        );

      await page.goto(`${srv.origin}/boards/${subBoard.id}`, { waitUntil: 'networkidle2' });
      // With the keyboard: from the card that has the focus to its checkbox
      await page.focus(`#entry-${cards[0].id} button`);
      await page.keyboard.press('x');
      await status('1 selected');
      await page.waitForFunction(
        () => document.activeElement.getAttribute('aria-label') === 'Select card Bulk one',
      );
      // A click on the text of the card selects it, too
      await page.click(`#entry-${cards[2].id} label`, { offset: { x: 20, y: 20 } });
      await status('2 selected');

      await page.click(`${bar} button[aria-label="Labels"]`);
      await page.waitForSelector('dialog[open] input[type="checkbox"]');
      await page.evaluate(() =>
        [...document.querySelectorAll('dialog[open] label')]
          .find((l) => l.textContent.includes('Bulk label'))
          .click(),
      );
      await clickText('Save');
      await isClosed();
      for (const [index, card] of cards.entries()) {
        const { labelIds } = await api(`/api/entries/${card.id}`);
        assert.deepEqual(labelIds, index === 1 ? [] : [label.id]);
      }

      await page.click(`${bar} button[aria-label="Move"]`);
      await page.waitForSelector('dialog[open] select');
      await page.select('dialog[open] div:nth-of-type(2) > select', columns[1].id);
      await clickText('Move');
      await isClosed();
      await waitForTitles(1, ['Bulk one', 'Bulk three']);

      // The selection stays, and what a filter hides is not part of it
      await status('2 selected');
      await page.keyboard.press('f');
      await page.waitForSelector('[aria-label="Filter entries by text"]');
      await page.type('[aria-label="Filter entries by text"]', 'three');
      await status('1 selected');
      await page.click(`${bar} button[aria-label="Archive"]`);
      await waitForTitles(1, ['Bulk one']);
      await page.waitForFunction(() => document.body.innerText.includes('Archived 1 entry'));
      await clickText('Undo', 'body');
      await waitForTitles(1, ['Bulk one', 'Bulk three']);
      await clickText('Clear filter', 'body');

      await status('2 selected');
      await page.click(`${bar} button[aria-label="Delete"]`);
      await waitForTitles(1, []);
      await page.waitForFunction(() =>
        document.body.innerText.includes('Moved 2 entries to the trash'),
      );
      await clickText('Undo', 'body');
      await waitForTitles(1, ['Bulk one', 'Bulk three']);
      await page.evaluate(() => document.activeElement.blur());
      await page.keyboard.press('Escape');
      await page.waitForFunction((bar) => !document.querySelector(bar), {}, bar);

      const ids = cards.map((c) => c.id);
      await api('/api/entries/bulk', 'POST', { action: 'delete', ids });
      assert.deepEqual(await titlesIn(0), []);
      await api(`/api/labels/${label.id}`, 'DELETE');
      await collectCsp();
    });

    await test('entries get done by hand, in a column for it, and several at once', async () => {
      const board = await api(`/api/columns/${col1Id}/entries`, 'POST', {
        type: 'board',
        title: 'Chores',
      });
      const [todo, doing, done] = (await api(`/api/boards/${board.id}`)).columns;
      const add = (column, title) =>
        api(`/api/columns/${column.id}/entries`, 'POST', { type: 'card', title });
      const late = await add(todo, 'Late');
      const other = await add(doing, 'Other');
      await api(`/api/entries/${late.id}`, 'PATCH', { dueDate: '2020-01-01' });
      const isDone = async (id) => (await api(`/api/entries/${id}`)).isDone;
      const saved = (id, expected) =>
        waitFor(`done is ${expected}`, async () => (await isDone(id)) === expected);
      const card = (id, text) =>
        page.waitForFunction(
          (id, text) => document.getElementById(`entry-${id}`)?.innerText.includes(text),
          {},
          id,
          text,
        );

      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      await card(late.id, 'Overdue');
      await page.hover(`#entry-${late.id}`);
      await page.click(`#entry-${late.id} button[aria-label="Late is done"]`);
      await card(late.id, 'Done, was due');
      await saved(late.id, true);

      // In the dialog, where it is only saved with the rest
      await page.click(`#entry-${late.id} button[aria-label="Edit card Late"]`);
      await page.waitForSelector('dialog[open] input[name="done"]:checked');
      await page.click('dialog[open] input[name="done"]');
      assert.equal(await isDone(late.id), true);
      await clickButton(page, 'Save');
      await card(late.id, 'Overdue');
      assert.equal(await isDone(late.id), false);

      // Moved with the keyboard to the last column, and back out of it
      const move = async (key, times) => {
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await page.focus(`[data-drag-handle="entry:${late.id}"]`);
        await page.keyboard.press('Enter');
        for (let i = 0; i < times; i++) await page.keyboard.press(key);
        await page.keyboard.press('Enter');
      };
      assert.equal(done.marksDone, true);
      await move('ArrowRight', 2);
      await saved(late.id, true);
      await card(late.id, 'Done, was due');
      await move('ArrowLeft', 2);
      await saved(late.id, false);
      await card(late.id, 'Overdue');

      // A column asks what to do with the entries in it
      const marker = (title) => `button[aria-label="Column ${title} marks entries as done"]`;
      await page.hover(`#col-${doing.id}`);
      await page.click(marker('In Progress'));
      await clickButton(page, 'Cancel');
      assert.ok(await page.$(`${marker('In Progress')}[aria-pressed="false"]`));
      await page.click(marker('In Progress'));
      await clickButton(page, 'Only new ones');
      await page.waitForSelector(`${marker('In Progress')}[aria-pressed="true"]`);
      assert.equal(await isDone(other.id), false);
      await page.click(marker('In Progress'));
      await page.waitForSelector(`${marker('In Progress')}[aria-pressed="false"]`);
      await page.click(marker('In Progress'));
      await clickButton(page, 'Mark as done');
      await saved(other.id, true);

      // The filter, and several at once
      await page.click('button[title="Filter entries"]');
      await page.select('select[aria-label="Filter by status"]', 'done');
      await page.waitForFunction((id) => !document.getElementById(`entry-${id}`), {}, late.id);
      await card(other.id, 'Other');
      await page.select('select[aria-label="Filter by status"]', 'any');
      await page.click('button[aria-label="Select entries"]');
      await clickText('Select all 2', 'body');
      const bar = '[aria-label="Selected entries"]';
      await page.click(`${bar} button[aria-label="Mark as done"]`);
      await saved(late.id, true);
      await page.waitForSelector(`${bar} button[aria-label="Mark as not done"]:not(:disabled)`);
      await page.click(`${bar} button[aria-label="Mark as not done"]`);
      await saved(other.id, false);
      await collectCsp();
      await api(`/api/entries/${board.id}`, 'DELETE');
    });

    await test('the dialog, the focus, and the inbox follow when an entry gets done', async () => {
      const board = await api(`/api/columns/${col1Id}/entries`, 'POST', {
        type: 'board',
        title: 'Follow-up',
      });
      const [todo, doing, done] = (await api(`/api/boards/${board.id}`)).columns;
      const add = async (title, dueDate) => {
        const payload = { type: 'card', title };
        const { id } = await api(`/api/columns/${todo.id}/entries`, 'POST', payload);
        await api(`/api/entries/${id}`, 'PATCH', { dueDate });
        return id;
      };
      const first = await add('First', '2020-01-01');
      await add('Second', '2020-01-02');
      const db = new DatabaseSync(path.join(tmpDir, 'matryo.db'));
      db.prepare(
        `INSERT INTO inbox_items (user_id, entry_id, kind, due_date)
         SELECT id, ?, 'due', '2020-01-01' FROM users WHERE username = ?`,
      ).run(first, USER);
      db.close();
      const unread = () =>
        page.$eval('header a[href="/inbox"]', (a) => Number(/\d+/.exec(a.ariaLabel)?.[0] ?? 0));
      const waitForUnread = (count) =>
        waitFor(`${count} unread items`, async () => (await unread()) === count);

      await page.goto(`${srv.origin}/boards/${board.id}`, { waitUntil: 'networkidle2' });
      const before = await unread();
      assert.ok(before > 0);
      await page.select('select[aria-label="Sort entries"]', 'due');
      const order = (titles) =>
        page.waitForFunction(
          (id, titles) =>
            [...document.querySelectorAll(`#col-${id} .entry-title`)]
              .map((el) => el.textContent.trim())
              .join() === titles,
          {},
          todo.id,
          titles,
        );
      await order('First,Second');
      const mark = 'button[aria-label="First is done"]';
      await page.focus(mark);
      await page.keyboard.press('Space');
      await order('Second,First');
      await waitForUnread(before - 1);
      assert.equal(await page.evaluate(() => document.activeElement?.ariaLabel), 'First is done');
      await page.keyboard.press('Space');
      await order('First,Second');
      await waitForUnread(before);
      await page.select('select[aria-label="Sort entries"]', 'manual');

      // The checkbox shows what the column does, and is what gets saved
      const openDialog = async () => {
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        await page.click(`#entry-${first} button[aria-label="Edit card First"]`);
        await page.waitForSelector('dialog[open] #entry-column');
      };
      const choose = async (column, expected) => {
        await page.select('#entry-column', column.id);
        await page.waitForFunction(
          (expected) =>
            document.querySelector('dialog[open] input[name="done"]').checked === expected,
          {},
          expected,
        );
      };
      const savedAs = (column, isDone) =>
        waitFor(`done is ${isDone}`, async () => {
          const entry = await api(`/api/entries/${first}`);
          return entry.columnId === column.id && entry.isDone === isDone;
        });
      await openDialog();
      await choose(done, true);
      await choose(doing, false);
      await choose(done, true);
      await clickButton(page, 'Save');
      await savedAs(done, true);
      await waitForUnread(before - 1);
      await openDialog();
      await choose(doing, false);
      await page.click('dialog[open] input[name="done"]');
      await clickButton(page, 'Save');
      await savedAs(doing, true);
      await openDialog();
      await choose(done, true);
      await page.click('dialog[open] input[name="done"]');
      await clickButton(page, 'Save');
      await savedAs(done, false);
      await waitForUnread(before);
      await collectCsp();
      await api(`/api/entries/${board.id}`, 'DELETE');
    });

    await test('bookmarks from a browser are added without changing anything else', async () => {
      const { columns } = await api('/api/boards/root');
      const known = await api(`/api/columns/${columns[0].id}/entries`, 'POST', {
        type: 'link',
        title: 'Known',
        url: 'https://example.com/known-bookmark',
      });
      const before = (await api('/api/boards/root')).columns[0].entries.length;
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await openSettings('backup');
      const choose = (name, content) =>
        page.$eval(
          'input[data-content-import]',
          (input, name, content) => {
            const transfer = new DataTransfer();
            transfer.items.add(new File([content], name));
            input.files = transfer.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
          },
          name,
          content,
        );
      const shows = (text) =>
        page.waitForFunction(
          (text) => document.querySelector('main').textContent.replace(/\s+/g, ' ').includes(text),
          {},
          text,
        );
      await choose('notes.txt', 'hello');
      await shows('neither a Trello board nor a bookmarks file');
      await choose(
        'bookmarks.html',
        `<!DOCTYPE NETSCAPE-Bookmark-file-1><H1>Smoke bookmarks</H1><DL><p>
          <DT><A HREF="https://example.com/known-bookmark">Known</A>
          <DT><H3>Folder</H3><DL><p><DT><A HREF="https://example.com/new-bookmark">New</A></DL><p>
        </DL>`,
      );
      await shows('Smoke bookmarks (2 links, 1 collection)');
      await clickText('Import', 'main');
      await shows('Added 2 entries, left out 1 link you have saved already.');
      const { entries } = (await api('/api/boards/root')).columns[0];
      assert.equal(entries.length, before + 1);
      const added = entries.at(-1);
      assert.equal(added.type, 'collection');

      // The link leads to the new collection
      await page.click(`main a[href="/boards/${added.id}"]`);
      await page.waitForFunction(
        () => document.querySelector('main h1')?.textContent.trim() === 'Smoke bookmarks',
      );
      await api('/api/entries/bulk', 'POST', { action: 'delete', ids: [known.id, added.id] });
      await collectCsp();
    });

    await test('a Trello board is imported with a token, and its files follow', async () => {
      const id = (n) => String(n).padStart(24, '0');
      const file = (n, name) => ({
        id: id(n),
        name,
        fileName: name,
        url: `https://trello.com/1/cards/${id(2)}/attachments/${id(n)}/download/${name}`,
        bytes: 5,
        isUpload: true,
      });
      const answers = {
        boards: {
          boards: [
            { id: id(1), name: 'Smoke Trello' },
            { id: id(6), name: 'Second board' },
          ],
        },
        board: {
          maxFileBytes: 1024,
          maxFiles: 100,
          board: {
            name: 'Smoke Trello',
            lists: [{ id: id(3), name: 'To do', pos: 1 }],
          },
        },
      };
      const pages = {
        cards: [
          {
            id: id(2),
            name: 'With files',
            idList: id(3),
            pos: 1,
            attachments: [file(4, 'good.txt'), file(5, 'bad.txt')],
          },
        ],
        comments: [],
      };
      const sent = [];
      let expired = false;
      const answerTrello = (request) => {
        const name = /\/api\/import\/trello\/(\w+)$/.exec(request.url())?.[1];
        if (!name) return void request.continue();
        const body = JSON.parse(request.postData());
        sent.push({ name, body });
        const fails = name === 'file' && body.name === 'bad.txt';
        const found =
          name === 'page'
            ? { items: pages[body.kind], next: null }
            : (answers[name] ?? { stored: true });
        void request.respond({
          status: expired ? 403 : fails ? 404 : 200,
          contentType: 'application/json',
          body: JSON.stringify(
            expired ? { error: 'Expired' } : fails ? { error: 'Not there' } : found,
          ),
        });
      };
      const shows = (text) =>
        page.waitForFunction(
          (text) => document.querySelector('main').textContent.replace(/\s+/g, ' ').includes(text),
          {},
          text,
        );
      // An admin has to add a key first
      await openSettings('backup');
      const hasImport = () =>
        page.$$eval('main button', (buttons) =>
          buttons.some((b) => b.textContent.trim() === 'Import directly from Trello'),
        );
      assert.equal(await hasImport(), false);
      const keyField = 'input[aria-label="API key for Trello"]';
      await page.type(keyField, 'too-short');
      await clickText('Save', 'main');
      await shows('An API key of Trello has 32 characters');
      await page.$eval(keyField, (input) => input.select());
      await page.type(keyField, '0123456789abcdef0123456789abcdef');
      await clickText('Save', 'main');
      await shows('The API key was saved.');
      await waitFor('the import from Trello appears', hasImport);

      // The answers are made up, so that no test contacts Trello
      await page.setRequestInterception(true);
      page.on('request', answerTrello);
      await clickText('Import directly from Trello', 'main');
      const link = await page.$eval(
        'main a[href^="https://trello.com/1/authorize"]',
        (a) => a.href,
      );
      const params = Object.fromEntries(new URL(link).searchParams);
      assert.equal(params.scope, 'read');
      assert.equal(params.key, '0123456789abcdef0123456789abcdef');
      assert.equal(params.expiration, '1day');
      await page.type('main form input[type="password"]', 'smoke-token-0123456789');
      await clickText('Show boards', 'main');
      await page.waitForSelector('main form select');
      await clickText('Continue', 'main');
      await shows('Smoke Trello (1 column, 1 card)');
      await shows('2 attached files are copied from Trello after the import.');
      await clickText('Import', 'main');
      await shows('Attached 1 file.');
      await shows('1 file is still a link to Trello: bad.txt on With files: Not there');

      // The next board does not need the token again, unless it has expired
      await clickText('Import directly from Trello', 'main');
      await page.waitForSelector('main form select');
      assert.equal(await page.$eval('main form select', (s) => s.value), id(6));
      assert.equal(sent.filter((s) => s.name === 'boards').length, 1);
      expired = true;
      await clickText('Continue', 'main');
      await page.waitForSelector('main form input[type="password"]');
      await shows('Expired');
      assert.equal(await page.$eval('main form input[type="password"]', (i) => i.value), '');
      await clickText('Cancel', 'main');
      page.off('request', answerTrello);
      await page.setRequestInterception(false);

      const added = (await api('/api/boards/root')).columns[0].entries.at(-1);
      const [card] = (await api(`/api/boards/${added.id}`)).columns[0].entries;
      const files = sent.filter((s) => s.name === 'file').map((s) => s.body);
      assert.deepEqual(
        files.map((f) => [f.name, f.entryId, f.token]),
        ['good.txt', 'bad.txt'].map((name) => [name, card.id, 'smoke-token-0123456789']),
      );
      const stored = await page.evaluate(() =>
        JSON.stringify({ ...localStorage, ...sessionStorage }),
      );
      assert.ok(!stored.includes('smoke-token'));
      await clickText('Remove key', 'main');
      await shows('The API key was removed.');
      await waitFor('the import from Trello is gone', async () => !(await hasImport()));
      await api('/api/entries/bulk', 'POST', { action: 'delete', ids: [added.id] });
      await collectCsp();
    });

    await test('the app is in German for German browsers, or when it is chosen', async () => {
      const context = await browser.createBrowserContext();
      const german = await context.newPage();
      await german.setExtraHTTPHeaders({ 'Accept-Language': 'de-DE,de;q=0.9' });
      await german.goto(`${srv.origin}/login`, { waitUntil: 'networkidle2' });
      const readLogin = () =>
        german.evaluate(() => [
          document.documentElement.lang,
          document.querySelector('h1').textContent.trim(),
          document.querySelector('button[type="submit"]').textContent.trim(),
        ]);
      assert.deepEqual(await readLogin(), ['de-DE', 'Bei Matryo anmelden', 'Anmelden']);
      const wrong = await german.evaluate(() =>
        fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'nobody', password: 'wrong-password' }),
        }).then((res) => res.json()),
      );
      assert.equal(wrong.error, 'Benutzername oder Passwort ist falsch');
      await context.close();

      await openSettings('appearance');
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2' }),
        page.select('#language', 'de'),
      ]);
      const read = () =>
        page.evaluate(() => [
          document.documentElement.lang,
          document.querySelector('aside a[href="/my-work"]').textContent.trim(),
        ]);
      assert.deepEqual(await read(), ['de', 'Meine Aufgaben']);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2' }),
        page.select('#language', 'auto'),
      ]);
      assert.deepEqual(await read(), ['en-US', 'My work']);
      await collectCsp();
    });

    await test('dates follow the region of the browser, before and after the page is active', async () => {
      const readTimes = async (language) => {
        await page.setExtraHTTPHeaders({ 'Accept-Language': language });
        await openSettings('notifications');
        // Without a reload, so that the browser creates the page itself
        for (const section of ['appearance', 'notifications']) {
          await page.click(`main a[href="/settings/${section}"]`);
          await page.waitForSelector(`main a[href="/settings/${section}"][aria-current="page"]`);
        }
        return page.evaluate(async () => {
          const threeOClock = (doc) =>
            [...doc.querySelectorAll('main select')].find((s) => s.options.length === 24)
              .options[15].textContent;
          const html = await (await fetch(location.href)).text();
          const sent = new DOMParser().parseFromString(html, 'text/html');
          return [document.documentElement.lang, threeOClock(sent), threeOClock(document)];
        });
      };
      const [british, sentBritish, shownBritish] = await readTimes('en-GB,en;q=0.9');
      assert.equal(british, 'en-GB');
      assert.equal(shownBritish.trim(), '15:00');
      assert.equal(sentBritish.trim(), shownBritish.trim());
      const [american, sentAmerican, shownAmerican] = await readTimes('en-US,en;q=0.9');
      assert.equal(american, 'en-US');
      assert.match(shownAmerican.trim(), /^3.*PM$/);
      assert.equal(sentAmerican.trim(), shownAmerican.trim());
      await page.setExtraHTTPHeaders({});
    });

    await test('My work follows the time zone of the browser and changes made elsewhere', async () => {
      const { columns } = await api(`/api/boards/${subBoard.id}`);
      const card = await api(`/api/columns/${columns[0].id}/entries`, 'POST', {
        type: 'card',
        title: 'Due card',
      });
      // These two never share a calendar day. The date is the later one.
      const [ahead, behind] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'];
      const dueDate = new Date().toLocaleDateString('sv', { timeZone: ahead });
      await api(`/api/entries/${card.id}`, 'PATCH', { dueDate });

      const groupOf = (title) =>
        page.waitForFunction(
          (text) =>
            [...document.querySelectorAll('main section')]
              .find((section) => section.textContent.includes(text))
              ?.getAttribute('aria-labelledby'),
          {},
          title,
        );
      await page.emulateTimezone(ahead);
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('aside a[href="/my-work"]');
      assert.equal(await (await groupOf('Due card')).jsonValue(), 'work-today');
      assert.equal(
        await page.$eval('aside [aria-current="page"]', (el) => el.pathname),
        '/my-work',
      );
      await page.emulateTimezone(behind);
      await page.reload({ waitUntil: 'networkidle2' });
      assert.equal(await (await groupOf('Due card')).jsonValue(), 'work-soon');

      // Changed without this page
      await api(`/api/entries/${card.id}`, 'PATCH', { title: 'Late card', dueDate: '2020-01-31' });
      assert.equal(await (await groupOf('Late card')).jsonValue(), 'work-overdue');

      await page.setViewport({ width: 375, height: 700 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      assert.equal(overflow, 0);
      await page.setViewport({ width: 1280, height: 800 });
      await collectCsp();

      await page.click('main section a');
      await page.waitForSelector(`#entry-${card.id}`);
      assert.equal(new URL(page.url()).pathname, `/boards/${subBoard.id}`);
      await page.emulateTimezone();
    });

    await test('the time zone for reminders comes from the browser and can be changed', async () => {
      const { timeZone } = await api('/api/settings');
      assert.equal(timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
      const choose = async (label, value) => {
        const id = await page.$$eval(
          'main label[for]',
          (labels, label) => labels.find((l) => l.textContent.trim() === label).htmlFor,
          label,
        );
        await page.select(`main [id="${id}"]`, value);
      };
      const saved = (key, value) =>
        waitFor(`${key} is saved`, async () => (await api('/api/settings'))[key] === value);
      await openSettings('notifications');
      await page.waitForSelector('main fieldset input[type="checkbox"]');
      await choose('Time zone', 'Asia/Tokyo');
      await saved('timeZone', 'Asia/Tokyo');
      await choose('Remind me', '7');
      await saved('reminderDays', 7);
      await choose('At', '0');
      await saved('reminderHour', 0);

      // Another browser does not change what was chosen
      await page.emulateTimezone('America/New_York');
      await page.reload({ waitUntil: 'networkidle2' });
      assert.equal((await api('/api/settings')).timeZone, 'Asia/Tokyo');
      await page.emulateTimezone();
      await api('/api/settings', 'PATCH', { timeZone, reminderDays: 0, reminderHour: 9 });
    });

    await test('F8: deleting the currently viewed board navigates to parent instead of 404', async () => {
      await page.goto(`${srv.origin}/boards/${subBoard.id}`, { waitUntil: 'networkidle2' });
      await collectCsp();

      await page.click('button[aria-label="Edit title and description"]');
      await page.waitForSelector('dialog[open] button[title="Delete board"]');
      await page.click('dialog[open] button[title="Delete board"]');
      await page.waitForSelector('dialog[open] button[value="confirm"]');
      await page.click('dialog[open] button[value="confirm"]');
      await page.waitForFunction(() => location.pathname === '/', { timeout: 5000 });
      const heading = await page.$eval('h1', (el) => el.textContent?.trim());
      assert.equal(heading, 'Home');
    });

    await test('F16: mobile drawer opens as modal <dialog>, traps focus, and closes on Escape', async () => {
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.click('button[aria-label="Open boards sidebar"]');
      await new Promise((r) => setTimeout(r, 100));

      const drawerCheck = await page.evaluate(() => {
        const dlg = document.getElementById('mobile-nav-drawer');
        return {
          isDialog: dlg?.tagName === 'DIALOG',
          isOpen: Boolean(dlg?.hasAttribute('open')),
          focusInside: Boolean(dlg?.contains(document.activeElement)),
        };
      });
      assert.equal(drawerCheck.isDialog, true);
      assert.equal(drawerCheck.isOpen, true);
      assert.equal(drawerCheck.focusInside, true);

      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 100));
      const afterEsc = await page.evaluate(() => ({
        isOpen: Boolean(document.getElementById('mobile-nav-drawer')?.hasAttribute('open')),
        activeAria: document.activeElement?.getAttribute('aria-label'),
      }));
      assert.equal(afterEsc.isOpen, false);
      assert.equal(afterEsc.activeAria, 'Open boards sidebar');

      // N5: widening viewport past md while drawer is open closes the drawer
      await page.click('button[aria-label="Open boards sidebar"]');
      await new Promise((r) => setTimeout(r, 100));
      await page.setViewport({ width: 1280, height: 800 });
      await new Promise((r) => setTimeout(r, 100));
      const openAfterResize = await page.evaluate(() =>
        Boolean(document.getElementById('mobile-nav-drawer')?.hasAttribute('open')),
      );
      assert.equal(openAfterResize, false, 'Mobile drawer must close when widened to desktop');
    });

    await test('cards and columns can be dragged by touch, and the board scrolls along', async () => {
      const card = await api(`/api/columns/${col1Id}/entries`, 'POST', {
        type: 'card',
        title: 'Touch Card',
      });
      const board = async () => (await api('/api/boards/root')).columns;
      const target = (await board())[2];
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });

      const dragToRightEdge = async (handle, isThere) => {
        await page.$eval(handle, (el) => el.scrollIntoView({ block: 'center', inline: 'start' }));
        const box = await (await page.$(handle)).boundingBox();
        await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
        await page.touchscreen.touchMove(200, 300);
        await page.touchscreen.touchMove(380, 300);
        await page.waitForFunction(isThere, { polling: 50 }, target.id);
        await page.touchscreen.touchMove(200, 300);
        assert.ok(await page.$('.touch-drag-badge'));
        await page.touchscreen.touchEnd();
        assert.equal(await page.$('.touch-drag-badge'), null);
      };
      const isTargetInView = (id) =>
        Math.abs(document.getElementById(`col-${id}`).getBoundingClientRect().left) < 60;

      await dragToRightEdge(`[data-drag-handle="entry:${card.id}"]`, isTargetInView);
      await waitFor('the card is stored in the third column', async () =>
        (await board())[2].entries.some((e) => e.id === card.id),
      );
      await dragToRightEdge(`[data-drag-handle="column:${col1Id}"]`, isTargetInView);
      await waitFor('the first column has moved', async () => (await board())[0].id !== col1Id);
      await api(`/api/columns/${col1Id}`, 'PATCH', { position: 0 });

      // A tap does nothing, and scrolling still works everywhere else.
      await page.tap(`[data-drag-handle="entry:${card.id}"]`);
      assert.equal(await page.$('.touch-drag-badge'), null);
      await page.setViewport({ width: 1280, height: 800 });
    });

    await test('the service worker keeps no private data and replaces files of older versions', async () => {
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        await registration.unregister();
        await caches.open('matryo-older');
      });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      await page.waitForFunction(async () => !(await caches.has('matryo-older')));
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      // Pages, data, and images are now requested through the service worker.
      await page.goto(`${srv.origin}/my-work`, { waitUntil: 'networkidle2' });
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      const paths = await page.evaluate(async () => {
        const names = await caches.keys();
        const cached = await Promise.all(names.map(async (n) => (await caches.open(n)).keys()));
        return cached.flat().map((request) => new URL(request.url).pathname);
      });
      assert.ok(paths.some((p) => p.startsWith('/_app/immutable/')));
      const others = paths.filter((p) => !p.startsWith('/_app/immutable/'));
      assert.deepEqual(others, ['/offline.html']);
    });

    await test('push messages reach the service worker, and devices can be removed', async () => {
      const board = await api(`/api/columns/${col1Id}/entries`, 'POST', {
        type: 'board',
        title: 'Push Board',
      });
      const db = new DatabaseSync(path.join(tmpDir, 'matryo.db'));
      const session = (await page.cookies()).find((c) => c.name === 'matryo_session').value;
      const hash = crypto.createHash('sha256').update(session).digest('hex');
      const { user_id: userId } = db
        .prepare('SELECT user_id FROM sessions WHERE token_hash = ?')
        .get(hash);
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO inbox_items (user_id, entry_id, kind, count) VALUES (?, ?, 'shared', 1)`,
        )
        .run(userId, board.id);
      // Real registrations would contact the push service of the browser
      db.prepare(
        `INSERT INTO push_devices (id, user_id, session_hash, endpoint, p256dh, auth, name)
         VALUES ('smoke', ?, ?, 'https://push.invalid/x', 'x', 'x', 'Smoke Browser')`,
      ).run(userId, hash);
      db.close();

      await page.browserContext().overridePermissions(srv.origin, ['notifications']);
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      const unread = (await api('/api/inbox')).unread;
      const cdp = await page.createCDPSession();
      const registrationId = await new Promise((resolve) => {
        cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
          const own = registrations.find((r) => r.scopeURL.startsWith(srv.origin) && !r.isDeleted);
          if (own) resolve(own.registrationId);
        });
        void cdp.send('ServiceWorker.enable');
      });
      await cdp.send('ServiceWorker.startWorker', { scopeURL: `${srv.origin}/` });
      const target = await browser.waitForTarget((t) => t.type() === 'service_worker');
      const worker = await target.worker();
      // Asking for the messages again and again can make Chrome lose one that is not on screen yet
      await worker.evaluate(() => {
        const show = self.registration.showNotification.bind(self.registration);
        self.shown = new Promise((resolve, reject) => {
          self.registration.showNotification = (...args) => {
            const result = show(...args);
            result.then(resolve, reject);
            return result;
          };
        });
      });
      const url = `/boards/${board.id}`;
      await cdp.send('ServiceWorker.deliverPushMessage', {
        origin: srv.origin,
        registrationId,
        data: JSON.stringify({
          title: 'Push Board',
          body: 'Somebody shared this board with you',
          url,
          tag: 'smoke',
          ids: [Number(lastInsertRowid)],
        }),
      });
      const shown = await worker.evaluate(async () => {
        const timeout = new Promise((_, reject) => {
          setTimeout(() => reject(new Error('No push message was shown')), 10_000);
        });
        await Promise.race([self.shown, timeout]);
        const [message] = await self.registration.getNotifications();
        return [message?.title, message?.body, message?.data.url];
      });
      assert.deepEqual(shown, ['Push Board', 'Somebody shared this board with you', url]);

      // A click opens the board and marks the item as read
      const opened = await worker.evaluate(async () => {
        const address = new Promise((resolve) => {
          self.clients.openWindow = async (href) => resolve(href);
        });
        const [notification] = await self.registration.getNotifications();
        self.dispatchEvent(new self.NotificationEvent('notificationclick', { notification }));
        return address;
      });
      assert.equal(opened, srv.origin + url);
      await waitFor(
        'the item is read',
        async () => (await api('/api/inbox')).unread === unread - 1,
      );

      await openSettings('notifications');
      const toggle = (text) =>
        page.waitForFunction(
          (text) => document.querySelector('#push-toggle')?.textContent.trim() === text,
          {},
          text,
        );
      await toggle('Turn off');
      await page.click('#push-toggle');
      await toggle('Turn on');
      assert.deepEqual((await api('/api/push')).devices, []);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'push-toggle');
      await cdp.detach();
      await collectCsp();
      await api(`/api/entries/${board.id}`, 'DELETE');
    });

    await test('shared links survive signing in, and are only saved after a confirmation', async () => {
      const { share_target: target } = await (
        await fetch(`${srv.origin}/manifest.webmanifest`)
      ).json();
      const url = 'https://smoke-share.invalid/page?id=1';
      const query = new URLSearchParams({
        [target.params.title]: 'Shared page',
        [target.params.text]: `“A quote” ${url}`,
      });
      const cookies = await browser.cookies();
      const session = cookies.filter((c) => c.name === 'matryo_session');
      await browser.deleteCookie(...session);
      await page.goto(`${srv.origin}${target.action}?${query}`, { waitUntil: 'networkidle2' });
      const login = new URL(page.url());
      // The service worker moved it behind the `#`, so it is not part of the request
      assert.equal(login.pathname + login.search, '/login?next=%2Fshare');
      assert.ok(login.hash.includes('smoke-share.invalid'));
      await page.type('#username', USER);
      await page.type('#password', PASS);
      await page.click('button[type="submit"]');

      await page.waitForSelector('#share-board');
      const values = await page.$$eval(
        'main form input:not([type="checkbox"]), main form textarea',
        (all) => all.map((el) => el.value),
      );
      assert.deepEqual(values, [url, 'Shared page', '“A quote”']);
      const find = async () => (await api('/api/search?q=smoke-share')).results;
      assert.deepEqual(await find(), []);
      const column = await page.$eval('#share-column', (el) => el.options[1].value);
      await page.select('#share-column', column);
      await page.click('main form button[type="submit"]');
      await page.waitForFunction(() => document.querySelector('main').innerText.includes('Saved'));
      assert.equal(new URL(page.url()).hash, '');
      const [saved] = await find();
      assert.equal(saved.title, 'Shared page');

      // The place is remembered, and the link is recognized
      await page.goto(`${srv.origin}/share?${query}`, { waitUntil: 'networkidle2' });
      await page.waitForSelector('#share-column');
      assert.equal(await page.$eval('#share-column', (el) => el.value), column);
      await page.waitForFunction(() =>
        document.querySelector('main form').innerText.includes('You already saved this link'),
      );
      await api(`/api/entries/${saved.id}`, 'DELETE');
      await collectCsp();
    });

    await test('an open app loads new files after an upgrade of the server', async () => {
      await page.evaluate(() => {
        const original = window.fetch;
        window.fetch = (input, init) =>
          String(input).includes('version.json')
            ? Promise.resolve(Response.json({ version: 'newer' }))
            : original(input, init);
        window.isOldPage = true;
        window.dispatchEvent(new Event('focus'));
      });
      await page.waitForFunction(() => document.body.innerText.includes('Matryo was updated'));
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2' }),
        page.click('a[href="/my-work"]'),
      ]);
      assert.equal(await page.evaluate(() => window.isOldPage), undefined);
      assert.equal(new URL(page.url()).pathname, '/my-work');
    });

    await test('a page explains that the server cannot be reached, and leads back', async () => {
      srv.server.kill();
      await new Promise((r) => srv.server.once('exit', r));
      await page.reload();
      assert.equal(await page.$eval('h1', (el) => el.textContent), 'Matryo cannot be reached');
      assert.equal(new URL(page.url()).pathname, '/my-work');

      srv = startBrowserServer();
      await waitForServer(srv.origin);
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), page.click('a')]);
      assert.equal(new URL(page.url()).pathname, '/my-work');
      assert.ok(await page.$('button[aria-label="Sign out"]'));
    });

    await test('the page with the backups stops asking when it is left or signed out', async () => {
      // Answers that a task is running, and refuses from the second question on if `isSignedOut`
      const open = async (isSignedOut) => {
        await page.goto(`${srv.origin}/settings/tokens`, { waitUntil: 'networkidle2' });
        await page.evaluate((isSignedOut) => {
          const { fetch } = window;
          window.questions = 0;
          window.fetch = async (url, options) => {
            if (url !== '/api/admin/backups') return fetch(url, options);
            window.questions++;
            await new Promise((r) => setTimeout(r, 300));
            if (isSignedOut && window.questions > 1) {
              return Response.json({ error: 'Signed out' }, { status: 403 });
            }
            const task = { id: 'x', kind: 'create', status: 'running' };
            return Response.json({
              backups: [],
              isComplete: true,
              folder: '',
              schedule: null,
              task,
            });
          };
        }, isSignedOut);
        await page.click('nav a[href="/settings/backups"]');
      };
      const questions = (count) =>
        page.waitForFunction((count) => window.questions === count, {}, count);

      await open(false);
      await questions(1);
      await page.click('nav a[href="/settings/tokens"]');
      await page.waitForSelector('nav a[href="/settings/tokens"][aria-current="page"]');
      await new Promise((r) => setTimeout(r, 2500));
      assert.equal(await page.evaluate(() => window.questions), 1);

      await open(true);
      await questions(2);
      await page.waitForSelector('main [role="alert"]');
      await new Promise((r) => setTimeout(r, 2500));
      assert.equal(await page.evaluate(() => window.questions), 2);
    });

    await test('the first admin can save, restore, and delete backups', async () => {
      const uploads = path.join(tmpDir, 'uploads');
      const firstUpload = () => fs.readdirSync(uploads).find((name) => name.endsWith('.webp'));
      const titles = () =>
        page.evaluate(async () => JSON.stringify(await (await fetch('/api/boards/tree')).json()));
      const addBoard = (title) =>
        page.evaluate(async (title) => {
          const { columns } = await (await fetch('/api/boards/root')).json();
          const res = await fetch(`/api/columns/${columns[0].id}/entries`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'board', title }),
          });
          return res.status;
        }, title);
      const says = (text) =>
        page.waitForFunction(
          (text) => document.querySelector('main [role="status"]')?.textContent.includes(text),
          { timeout: 30_000 },
          text,
        );

      // The address from before there was a page for backups
      await page.goto(`${srv.origin}/settings/backup`, { waitUntil: 'networkidle2' });
      assert.equal(new URL(page.url()).pathname, '/settings/import-export');
      await page.click('nav a[href="/settings/backups"]');
      await page.waitForSelector('nav a[href="/settings/backups"][aria-current="page"]');
      await clickText('Create backup now', 'main');
      await says('was saved');
      const [name] = fs
        .readdirSync(path.join(tmpDir, 'backups'))
        .filter((f) => f.startsWith('matryo-backup-'));
      const row = `li[data-backup="${name}"]`;
      await page.waitForSelector(row);

      assert.equal(await addBoard('Added later'), 201);
      assert.match(await titles(), /Added later/);
      const image = firstUpload();
      const bytes = fs.readFileSync(path.join(uploads, image));
      fs.rmSync(path.join(uploads, image));

      const restore = async (password) => {
        await page.waitForSelector(`${row} button[aria-label^="Restore"]:not([disabled])`);
        await page.click(`${row} button[aria-label^="Restore"]`);
        await page.waitForSelector('dialog[open] input[type="password"]');
        await page.type('dialog[open] input[type="password"]', password);
        await page.keyboard.press('Enter');
      };
      await restore('wrong-password');
      await page.waitForSelector('dialog[open] [role="alert"]');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      assert.match(await titles(), /Added later/);

      await restore(PASS);
      await says('was restored');
      assert.doesNotMatch(await titles(), /Added later/);
      assert.match(await titles(), /Team Board/);
      assert.ok(fs.readFileSync(path.join(uploads, image)).equals(bytes));
      assert.equal(await page.$('main [role="alert"]'), null);
      await page.waitForSelector('li[data-backup^="matryo-before-restore-"]');

      await page.click(`${row} button[aria-label^="Delete"]`);
      await page.waitForSelector('dialog[open] button[value="confirm"]');
      await page.click('dialog[open] button[value="confirm"]');
      await says('was deleted');
      assert.equal(await page.$(row), null);
      assert.ok(!fs.existsSync(path.join(tmpDir, 'backups', name)));
    });

    await test('the first admin can reset Matryo and keeps the account', async () => {
      const uploads = path.join(tmpDir, 'uploads');
      const filesIn = (dir) =>
        fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
      const users = () =>
        page.evaluate(async () => {
          const { users } = await (await fetch('/api/admin/users')).json();
          return users.map((u) => [u.username, u.role]);
        });
      const inSidebar = () =>
        page.evaluate(async () => JSON.stringify(await (await fetch('/api/boards/tree')).json()));
      assert.ok(filesIn(uploads).length > 0);
      assert.match(await inSidebar(), /Team Board/);

      // Another admin gets neither the page nor the controls for the first one
      const guestId = await page.evaluate(async () => {
        const { users } = await (await fetch('/api/admin/users')).json();
        return users.find((u) => u.username === 'guest').id;
      });
      await page.evaluate(
        (id) =>
          fetch(`/api/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: '{"role":"admin"}',
          }),
        guestId,
      );
      const guest = await browser.createBrowserContext();
      try {
        const other = await guest.newPage();
        await other.goto(`${srv.origin}/login`, { waitUntil: 'networkidle2' });
        await other.type('#username', 'guest');
        await other.type('#password', PASS);
        await other.keyboard.press('Enter');
        await other.waitForSelector('button[aria-label="Sign out"]');
        await other.goto(`${srv.origin}/settings/reset`, { waitUntil: 'networkidle2' });
        assert.equal(new URL(other.url()).pathname, '/settings/appearance');
        assert.equal(await other.$('nav a[href="/settings/reset"]'), null);
        await other.goto(`${srv.origin}/settings/users`, { waitUntil: 'networkidle2' });
        const role = `select[aria-label="Role of ${USER}"]`;
        await other.waitForSelector(role);
        assert.deepEqual(
          await other.$eval(role, (el) => [
            el.disabled,
            el.closest('li').querySelectorAll('button').length,
          ]),
          [true, 0],
        );
      } finally {
        await guest.close();
      }

      await page.goto(`${srv.origin}/settings/reset`, { waitUntil: 'networkidle2' });
      const submit = async (password, answer) => {
        await page.$eval('main input[type="password"]', (input) => input.select());
        await page.type('main input[type="password"]', password);
        await page.keyboard.press('Enter');
        await page.waitForSelector('dialog[open] button[value="confirm"]');
        const question = await page.$eval('dialog[open]', (el) => el.textContent);
        await page.click(`dialog[open] button[value="${answer}"]`);
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        return question;
      };
      await submit(PASS, 'cancel');
      await submit('wrong-password', 'confirm');
      await page.waitForSelector('main form [role="alert"]');
      assert.ok(filesIn(uploads).length > 0);
      assert.ok((await users()).length > 1);

      await page.click('main input[id$="-deleteUsers"]');
      const saves = () =>
        page.$eval('main input[id$="-saveBackup"]', (i) => [i.checked, i.disabled]);
      await page.click('main input[id$="-deleteBackups"]');
      assert.deepEqual(await saves(), [false, true]);
      await page.click('main input[id$="-deleteBackups"]');
      assert.deepEqual(await saves(), [true, false]);
      const question = await submit(PASS, 'confirm');
      assert.match(
        question,
        /After a backup.*127\.0\.0\.1:4192.*[1-9]\d* entries.*[1-9]\d* other account/s,
      );
      await page.waitForFunction(() =>
        document.querySelector('main form [role="status"]').textContent.includes('was reset'),
      );
      assert.ok(
        fs
          .readdirSync(path.join(tmpDir, 'backups'))
          .some((f) => f.startsWith('matryo-before-reset-')),
      );
      assert.deepEqual(filesIn(uploads), []);
      assert.deepEqual(await users(), [[USER, 'admin']]);
      assert.doesNotMatch(await inSidebar(), /Team Board/);

      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle2' });
      assert.ok(await page.$('button[aria-label="Sign out"]'));
      assert.equal(await page.$('[id^="entry-"]'), null);
    });

    await test('zero CSP violations and zero uncaught page errors', async () => {
      await collectCsp();
      assert.deepEqual(cspViolations, [], `CSP violations: ${cspViolations.join('; ')}`);
      assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join('; ')}`);
    });
  } finally {
    await browser?.close().catch(() => {});
    srv.server.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  if (!fs.existsSync(BUILD_ENTRY)) {
    throw new Error('Production build missing. Run `pnpm build` first.');
  }
  await runHttpTests();
  await runUploadAndBrowserTests();
  console.log('\nAll smoke tests passed.\n');
}

main().catch((err) => {
  console.error('\nSmoke test failed:', err);
  process.exit(1);
});
