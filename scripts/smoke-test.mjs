import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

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

async function test(name, fn) {
  await fn();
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
      assert.ok(!scriptSrc.includes("'unsafe-inline'"), `script-src must not allow unsafe-inline: ${scriptSrc}`);
      assert.ok(!scriptSrc.includes("'unsafe-eval'"), `script-src must not allow unsafe-eval: ${scriptSrc}`);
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
    const cookieHeaders = { 'Content-Type': 'application/json', Origin: srv1.origin, Cookie: cookie };

    await test('cross-origin mutating requests are rejected with 403', async () => {
      const res = await fetch(`${srv1.origin}/api/boards/root/columns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', Cookie: cookie },
        body: JSON.stringify({ title: 'Nope' }),
      });
      assert.equal(res.status, 403);
    });

    await test('upload over 512 KB returns 413 under default BODY_SIZE_LIMIT', async () => {
      const fd = new FormData();
      fd.append('file', new File([Buffer.alloc(650 * 1024, 0x42)], 'big.png', { type: 'image/png' }));
      const res = await fetch(`${srv1.origin}/api/uploads`, {
        method: 'POST',
        headers: { Origin: srv1.origin, Cookie: cookie },
        body: fd,
      });
      assert.equal(res.status, 413);
    });

    await test('bearer token cannot mint/revoke tokens, and extension origin works with bearer', async () => {
      const tokenRes = await fetch(`${srv1.origin}/api/auth/token`, {
        method: 'POST',
        headers: cookieHeaders,
      });
      assert.equal(tokenRes.status, 200);
      const { token } = await tokenRes.json();
      assert.ok(token.startsWith('mtr_'));

      const mintWithBearer = await fetch(`${srv1.origin}/api/auth/token`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Origin: srv1.origin },
      });
      assert.equal(mintWithBearer.status, 403);

      const extRes = await fetch(`${srv1.origin}/api/boards/root/columns`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          Origin: 'chrome-extension://abcdefghijklmnop',
        },
        body: JSON.stringify({ title: 'From Extension' }),
      });
      assert.equal(extRes.status, 201);
    });

    await test('link preview blocks private IP and API rejects invalid entry/column states', async () => {
      const ssrf = await fetch(`${srv1.origin}/api/links/preview`, {
        method: 'POST',
        headers: cookieHeaders,
        body: JSON.stringify({ url: 'http://127.0.0.1:8080/' }),
      });
      assert.equal(ssrf.status, 400);

      const root = await (await fetch(`${srv1.origin}/api/boards/root`, { headers: cookieHeaders })).json();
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
  } finally {
    srv1.server.kill();
    fs.rmSync(tmpDefault, { recursive: true, force: true });
  }
}

async function runUploadAndBrowserTests() {
  console.log('\nUpload limit + browser integration tests (BODY_SIZE_LIMIT=11M)');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-smoke-browser-'));
  const srv = startServer(4192, path.join(tmpDir, 'matryo.db'), {
    BODY_SIZE_LIMIT: '11M',
    MATRYO_USERNAME: USER,
    MATRYO_PASSWORD: PASS,
  });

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
      fd.append('file', new File([Buffer.alloc(650 * 1024, 0x42)], 'big.png', { type: 'image/png' }));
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
    });

    await test('T1 & S1: small chunked login works, oversized chunked login is capped/rejected', async () => {
      const smallStream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify({ username: USER, password: 'wrong-password' })),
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
          body: JSON.stringify({ type: 'card', title: `Filler Card ${i}`, description: 'Line\nLine' }),
        })
      ).json();
      lastCardId = c.id;
    }

    browser = await puppeteer.launch({
      executablePath: findBrowser(),
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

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

    await page.goto(`${srv.origin}/login`, { waitUntil: 'networkidle0' });
    await collectCsp();
    await page.type('#username', USER);
    await page.type('#password', PASS);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'networkidle0' }),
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
      assert.notEqual(activeIdAfterTab, 'entry-description', 'Tab must leave MarkdownEditor textarea');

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
      assert.equal(modalState.open, true, 'Dirty dialog must remain open even after repeated Escape');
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
      await page.goto(`${srv.origin}/#entry-${lastCardId}`, { waitUntil: 'networkidle0' });
      await new Promise((r) => setTimeout(r, 350));

      const scrollBeforeReset = await page.evaluate(() => {
        const list = document.querySelector('section[aria-label="To Do"] [role="list"]');
        return list?.scrollTop ?? 0;
      });
      assert.ok(scrollBeforeReset > 50, `expected initial hash scroll > 50, got ${scrollBeforeReset}`);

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
      assert.equal(scrollAfterFav, 0, `unrelated favorite must not jump scroll back (got ${scrollAfterFav})`);
    });

    await test('F8: deleting the currently viewed board navigates to parent instead of 404', async () => {
      await page.goto(`${srv.origin}/boards/${subBoard.id}`, { waitUntil: 'networkidle0' });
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
      await page.goto(`${srv.origin}/`, { waitUntil: 'networkidle0' });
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
