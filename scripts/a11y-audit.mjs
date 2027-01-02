import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.A11Y_PORT || 4179);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const USER = 'a11y-tester';
const PASS = 'a11y-secure-password';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice'];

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
  throw new Error(
    'No Chromium/Chrome binary found. Set PUPPETEER_EXECUTABLE_PATH to your browser path.',
  );
}

function loadPourBundle() {
  return fs.readFileSync(path.join(ROOT, 'node_modules/pour-cli/engine.iife.js'), 'utf8');
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/auth/status`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server did not respond at ${url} within ${timeoutMs}ms`);
}

async function seedSampleData() {
  const loginRes = await fetch(`${ORIGIN}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed during seed: HTTP ${loginRes.status}`);
  }
  const cookie = loginRes.headers.getSetCookie()[0].split(';')[0];
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie };

  const root = await (await fetch(`${ORIGIN}/api/boards/root`, { headers })).json();
  const firstColId = root.columns[0].id;

  // One label per color, so that the contrast of each is checked in both themes
  const labelIds = [];
  for (const color of ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple']) {
    const res = await fetch(`${ORIGIN}/api/labels`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: `Label ${color}`, color }),
    });
    if (!res.ok) throw new Error(`Could not create ${color} label: ${await res.text()}`);
    labelIds.push((await res.json()).id);
  }

  // One item for the archive and one for the trash
  for (const title of ['Archived Card', 'Deleted Card']) {
    const entry = await (
      await fetch(`${ORIGIN}/api/columns/${firstColId}/entries`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ type: 'card', title }),
      })
    ).json();
    await fetch(`${ORIGIN}/api/entries/${entry.id}`, {
      method: title === 'Deleted Card' ? 'DELETE' : 'PATCH',
      headers,
      body: title === 'Deleted Card' ? undefined : JSON.stringify({ archived: true }),
    });
  }

  const invite = await (
    await fetch(`${ORIGIN}/api/admin/invites`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ note: 'Audit' }),
    })
  ).json();

  const card = await (
    await fetch(`${ORIGIN}/api/columns/${firstColId}/entries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        type: 'card',
        title: 'Accessibility Audit Card',
        description:
          'Sample **Markdown** card with code:\n\n- [x] done\n- [ ] open\n\n```php\n<?php\necho "hello";\n```',
      }),
    })
  ).json();
  const patched = await fetch(`${ORIGIN}/api/entries/${card.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ dueDate: '2020-01-31', labelIds }),
  });
  if (!patched.ok) throw new Error(`Could not assign labels: ${await patched.text()}`);

  const link = await fetch(`${ORIGIN}/api/columns/${firstColId}/entries`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      type: 'link',
      title: 'WCAG 2.2 Specification',
      description: 'Official W3C accessibility guidelines.',
      url: 'https://www.w3.org/TR/WCAG22/',
      siteName: 'w3.org',
    }),
  });
  const { id: linkId } = await link.json();
  await fetch(`${ORIGIN}/api/entries/${linkId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ dueDate: '2020-01-31', isDone: true }),
  });

  const subBoard = await (
    await fetch(`${ORIGIN}/api/columns/${firstColId}/entries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        type: 'board',
        title: 'Sub Project',
        description: 'Nested Kanban board for auditing.',
      }),
    })
  ).json();

  const collection = await (
    await fetch(`${ORIGIN}/api/columns/${firstColId}/entries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        type: 'collection',
        title: 'Reading Collection',
        description: 'Grid collection for auditing.',
      }),
    })
  ).json();

  const colDetail = await (
    await fetch(`${ORIGIN}/api/boards/${collection.id}`, { headers })
  ).json();
  await fetch(`${ORIGIN}/api/columns/${colDetail.columns[0].id}/entries`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      type: 'link',
      title: 'Example Article',
      description: 'Saved inside collection.',
      url: 'https://example.com/article',
      siteName: 'example.com',
    }),
  });

  // A board shared by somebody else, which the audited user can only view
  const send = async (url, method, cookieValue, body) => {
    const res = await fetch(`${ORIGIN}${url}`, {
      method,
      headers: { ...headers, Cookie: cookieValue },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${url} failed: ${await res.text()}`);
    return { res, data: await res.json() };
  };
  const { data: guestInvite } = await send('/api/admin/invites', 'POST', cookie, {});
  const { res: joined } = await send('/api/auth/invite', 'POST', '', {
    token: guestInvite.path.split('/').at(-1),
    username: 'guest',
    displayName: 'Guest Person',
    password: PASS,
  });
  const guestCookie = joined.headers.getSetCookie()[0].split(';')[0];
  const { data: guestHome } = await send('/api/boards/root', 'GET', guestCookie);
  const { data: sharedBoard } = await send(
    `/api/columns/${guestHome.columns[0].id}/entries`,
    'POST',
    guestCookie,
    { type: 'board', title: 'Shared Board' },
  );
  const { data: shared } = await send(`/api/boards/${sharedBoard.id}`, 'GET', guestCookie);
  const { data: sharedCard } = await send(
    `/api/columns/${shared.columns[0].id}/entries`,
    'POST',
    guestCookie,
    { type: 'card', title: 'Shared Card', description: '- [x] done\n- [ ] open' },
  );
  await send(`/api/entries/${sharedCard.id}/comments`, 'POST', guestCookie, { body: 'A comment' });
  const { data: guestPeople } = await send('/api/users', 'GET', guestCookie);
  await send(
    `/api/boards/${sharedBoard.id}/members/${guestPeople.people[0].id}`,
    'PUT',
    guestCookie,
    { role: 'viewer' },
  );
  const { data: ownPeople } = await send('/api/users', 'GET', cookie);
  await send(`/api/boards/${subBoard.id}/members/${ownPeople.people[0].id}`, 'PUT', cookie, {
    role: 'editor',
  });
  const { data: team } = await send(`/api/boards/${subBoard.id}`, 'GET', cookie);
  const { data: teamCard } = await send(
    `/api/columns/${team.columns[0].id}/entries`,
    'POST',
    cookie,
    { type: 'card', title: 'Team Card', description: 'Same\nBefore' },
  );
  await send(`/api/entries/${teamCard.id}`, 'PATCH', cookie, {
    assigneeIds: [ownPeople.people[0].id],
    description: 'Same\nAfter',
  });
  // One entry for each group of My work, together with the overdue card above
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv');
  const { data: me } = await send('/api/users', 'GET', guestCookie);
  for (const [title, changes] of [
    ['Due today', { dueDate: day(0) }],
    ['Due soon', { dueDate: day(3) }],
    ['Due later', { dueDate: day(30) }],
    ['Without a date', { assigneeIds: [me.people[0].id] }],
  ]) {
    const { data: entry } = await send(
      `/api/columns/${team.columns[0].id}/entries`,
      'POST',
      cookie,
      { type: 'card', title },
    );
    await send(`/api/entries/${entry.id}`, 'PATCH', cookie, changes);
  }
  for (const author of [cookie, guestCookie]) {
    await send(`/api/entries/${teamCard.id}/comments`, 'POST', author, { body: 'A comment' });
  }

  // Several votes for an entry are only possible on one board, so both kinds of buttons are shown
  for (const [board, owner, limit] of [
    [subBoard, cookie, 3],
    [sharedBoard, guestCookie, null],
  ]) {
    const rules = { enabled: true, limit, stackable: limit !== null };
    await send(`/api/boards/${board.id}/voting`, 'PUT', owner, rules);
  }

  for (const [entry, owner] of [
    [teamCard, cookie],
    [sharedCard, guestCookie],
  ]) {
    await send(`/api/entries/${entry.id}/attachments`, 'POST', owner, { a: 'file' });
    for (const voter of [cookie, guestCookie]) {
      await send(`/api/entries/${entry.id}/votes`, 'PUT', voter);
    }
  }

  await send('/api/auth/tokens', 'POST', cookie, {
    name: 'Chrome',
    scope: 'extension',
    expiresAt: '2999-12-31T00:00:00Z',
  });

  await send('/api/templates', 'POST', guestCookie, {
    boardId: 'root',
    name: 'For everyone',
    isShared: true,
  });
  await send('/api/templates', 'POST', cookie, {
    boardId: subBoard.id,
    name: 'With entries',
    includeEntries: true,
    isShared: true,
  });

  const { data: publicLink } = await send(`/api/boards/${subBoard.id}/public-link`, 'PUT', cookie, {
    expiresAt: '2999-12-31T00:00:00Z',
    allowVotes: true,
  });

  return {
    publicPath: publicLink.path,
    sharedBoardId: sharedBoard.id,
    invitePath: invite.path,
    cookie,
    cardTitle: card.title,
    subBoardId: subBoard.id,
    collectionId: collection.id,
  };
}

async function runAuditOnPage(page, pourBundle, label) {
  await page.evaluate((code) => {
    if (!window.PourEngine) {
      (0, eval)(code);
    }
  }, pourBundle);

  const result = await page.evaluate(async (tags) => {
    return window.PourEngine.run(document, { tags, exclude: '#svelte-announcer' });
  }, TAGS);

  const violations = result.violations || [];
  const incomplete = result.incomplete || [];
  const vCount = violations.reduce((sum, r) => sum + (r.nodes?.length || 0), 0);
  const rCount = incomplete.reduce((sum, r) => sum + (r.nodes?.length || 0), 0);

  if (violations.length === 0) {
    console.log(`  ✓ ${label}: 0 violations (${rCount} to review)`);
  } else {
    console.log(
      `  ✗ ${label}: ${vCount} violation(s) across ${violations.length} rule(s) (${rCount} to review)`,
    );
    for (const rule of violations) {
      console.log(
        `    ● [${rule.impact}] ${rule.id} (${rule.nodes.length}): ${rule.help || rule.description}`,
      );
      for (const node of rule.nodes.slice(0, 3)) {
        const msg = node.failureSummary || node.message || '';
        console.log(
          `        ${node.target || node.selector || ''} ${msg ? `— ${msg.replace(/\s+/g, ' ').slice(0, 140)}` : ''}`,
        );
      }
    }
  }
  return vCount;
}

async function main() {
  const buildEntry = path.join(ROOT, 'build/index.js');
  if (!fs.existsSync(buildEntry)) {
    throw new Error('Production build missing. Run `pnpm build` first.');
  }

  const browserPath = findBrowser();
  const pourBundle = loadPourBundle();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-a11y-'));
  const dbPath = path.join(tmpDir, 'matryo.db');

  const server = spawn(process.execPath, [buildEntry], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      ORIGIN,
      DATABASE_PATH: dbPath,
      COOKIE_SECURE: 'false',
      MATRYO_USERNAME: USER,
      MATRYO_PASSWORD: PASS,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  let browser;
  let totalViolations = 0;

  try {
    await waitForServer(ORIGIN);
    const seed = await seedSampleData();

    browser = await puppeteer.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--accept-lang=en-US'],
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });

    console.log('\nPour WCAG 2.2 A+AA + best-practice audit\n');

    for (const theme of ['light', 'dark']) {
      console.log(`Theme: ${theme}`);

      // 1. Login page (unauthenticated)
      await page.deleteCookie({ name: 'matryo_session', url: ORIGIN });
      await page.goto(`${ORIGIN}/login`, { waitUntil: 'networkidle2' });
      await page.evaluate((t) => {
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', t);
      }, theme);
      await new Promise((r) => setTimeout(r, 250));
      totalViolations += await runAuditOnPage(page, pourBundle, `/login (${theme})`);

      for (const [name, path] of [
        ['invite', seed.invitePath],
        ['expired reset link', '/reset/expired'],
      ]) {
        await page.goto(`${ORIGIN}${path}`, { waitUntil: 'networkidle2' });
        await page.evaluate((t) => {
          document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
        }, theme);
        await new Promise((r) => setTimeout(r, 250));
        totalViolations += await runAuditOnPage(page, pourBundle, `/${name} (${theme})`);
      }
      await page.goto(`${ORIGIN}/login`, { waitUntil: 'networkidle2' });

      // Sign in via real form submit to match browser cookie flow
      await page.type('#username', USER);
      await page.type('#password', PASS);
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'networkidle2' }),
        page.click('button[type="submit"]'),
      ]);

      // Apply theme override
      await page.evaluate((t) => {
        localStorage.setItem('color-scheme', t);
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', t);
      }, theme);
      await new Promise((r) => setTimeout(r, 250));

      // 2. Home board
      totalViolations += await runAuditOnPage(page, pourBundle, `/ (${theme})`);

      // 3. Open card Markdown editor dialog
      await page.evaluate((title) => {
        const buttons = [...document.querySelectorAll('button')];
        const hit = buttons.find((b) => b.textContent?.includes(title));
        hit?.click();
      }, seed.cardTitle);
      await page.waitForSelector('dialog[open] #entry-title');
      await new Promise((r) => setTimeout(r, 200));
      totalViolations += await runAuditOnPage(page, pourBundle, `/ card modal (${theme})`);

      // The label field with open suggestions, one of them for a new label
      await page.click('button[aria-label="Remove label Label red"]');
      await page.type('dialog[open] input[role="combobox"]', 'Label re');
      await page.waitForSelector('[role="option"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `/ label suggestions (${theme})`);
      // Assign the label again, so the dialog closes without asking to discard changes
      await page.type('dialog[open] input[role="combobox"]', 'd');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));

      const openMore = async () => {
        await page.click('button[title="More actions"]');
        await page.waitForSelector('[popover]:popover-open[style*="top"]');
      };
      await openMore();
      totalViolations += await runAuditOnPage(page, pourBundle, `/ more actions (${theme})`);
      await page.keyboard.press('Escape');

      // 3b. Dialogs opened from the sidebar and the board header
      for (const [name, title] of [
        ['search', 'Search with filters'],
        ['labels modal', 'Manage labels'],
        ['templates modal', 'Manage board templates'],
        ['save template modal', 'Save board as template'],
        ['trash modal', 'Restore deleted items'],
        ['archive modal', 'Show 1 archived entry'],
      ]) {
        if (name === 'save template modal' || name === 'archive modal') await openMore();
        await page.click(`button[title="${title}"]`);
        await page.waitForSelector('dialog[open]');
        await new Promise((r) => setTimeout(r, 200));
        if (name === 'save template modal') {
          for (const box of await page.$$('dialog[open] input[type="checkbox"]')) await box.click();
          await page.waitForSelector('#template-shared-hint strong');
        }
        totalViolations += await runAuditOnPage(page, pourBundle, `/ ${name} (${theme})`);
        if (name === 'templates modal') {
          await page.click('button[aria-label="Edit template With entries"]');
          await page.waitForSelector('dialog[open] form button[data-action="remove"]');
          await page.click('dialog[open] form button[data-action="remove"]');
          await page.waitForSelector('dialog[open] form [role="status"]');
          totalViolations += await runAuditOnPage(page, pourBundle, `/ edit template (${theme})`);
          await page.keyboard.press('Escape');
          await page.waitForSelector('dialog[open] form button[data-action="add"]');
          await page.$$eval('dialog[open] form button', (buttons) => buttons.at(-1).click());
          await page.waitForFunction(() => !document.querySelector('dialog[open] form'));
        }
        if (name === 'search') {
          await page.click('dialog[open] button[title="Filter by label Label blue"]');
          await page.waitForSelector('dialog[open] ul[aria-label="Results"] a');
          await page.focus('dialog[open] ul[aria-label="Results"] a');
          totalViolations += await runAuditOnPage(page, pourBundle, `/ search results (${theme})`);
        }
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      }

      await page.keyboard.press('?');
      await page.waitForSelector('dialog[open] kbd');
      totalViolations += await runAuditOnPage(page, pourBundle, `/ shortcuts (${theme})`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));

      // 3c. Filter bar
      await page.select('select[aria-label="Sort entries"]', 'title');
      totalViolations += await runAuditOnPage(page, pourBundle, `/ sorted board (${theme})`);
      await page.select('select[aria-label="Sort entries"]', 'manual');
      await page.click('button[title="Filter entries"]');
      await page.waitForSelector('[aria-label="Filter this board"]');
      await page.click('button[title="Filter by labels"]');
      await page.waitForSelector('[popover]:popover-open[style*="top"]');
      await page.click('button[title="Filter by label Label blue"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `/ filter bar (${theme})`);

      // The question of a column that marks its entries as done
      await page.click('button[aria-label="Column To Do marks entries as done"]');
      await page.waitForSelector('dialog[open] button[value="alternative"]');
      await new Promise((r) => setTimeout(r, 200));
      totalViolations += await runAuditOnPage(page, pourBundle, `/ done column (${theme})`);
      await page.click('dialog[open] button[value="cancel"]');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));

      // 3d. Selecting several entries
      await page.click('button[aria-label="Select entries"]');
      await page.click('[role="listitem"] label > input[type="checkbox"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `/ selection (${theme})`);
      for (const action of ['Move', 'Labels', 'Due date']) {
        await page.click(`[aria-label="Selected entries"] button[aria-label="${action}"]`);
        await page.waitForSelector('dialog[open] form');
        await new Promise((r) => setTimeout(r, 200));
        totalViolations += await runAuditOnPage(page, pourBundle, `/ ${action} (${theme})`);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      }

      // 4. Nested sub-board
      await page.goto(`${ORIGIN}/boards/${seed.subBoardId}`, { waitUntil: 'networkidle2' });
      await page.evaluate((t) => {
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', t);
      }, theme);
      await new Promise((r) => setTimeout(r, 250));
      totalViolations += await runAuditOnPage(page, pourBundle, `/boards/:id (${theme})`);

      await page.click('button[aria-label="Edit title and description"]');
      await page.waitForSelector('dialog[open] button[title="Delete board"]');
      await page.click('dialog[open] button[title="Delete board"]');
      await page.waitForSelector('dialog[open] button[value="confirm"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `delete board (${theme})`);
      await page.click('dialog[open] button[value="cancel"]');
      await page.waitForFunction(() => !document.querySelector('dialog[open] [value="cancel"]'));
      if (await page.$('dialog[open]')) await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));

      // 4b. Sharing: the dialog for owners, and a board of somebody else
      await page.click('button[aria-label="Share with other people"]');
      await page.waitForSelector('dialog[open] select[aria-label="Access of Guest Person"]');
      await page.waitForSelector('dialog[open] input[aria-label="Address of the public link"]');
      await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('dialog[open] button')];
        buttons.find((b) => b.textContent.trim() === 'Revoke public link').click();
      });
      totalViolations += await runAuditOnPage(page, pourBundle, `share modal (${theme})`);
      const closeDialog = async () => {
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      };
      await closeDialog();

      await openMore();
      await page.click('button[title="Show what happened on this board"]');
      await page.waitForSelector('dialog[open] ol');
      totalViolations += await runAuditOnPage(page, pourBundle, `activity modal (${theme})`);
      await closeDialog();
      await openMore();
      await page.click('button[title="Set up votes for the entries on this board"]');
      await page.waitForSelector('dialog[open] input[type="number"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `voting modal (${theme})`);
      await closeDialog();
      await page.click('button[aria-label="Edit card Team Card"]');
      await page.waitForSelector('dialog[open] button[aria-label="Edit comment"]');
      await page.click('dialog[open] button[aria-label^="Remove file"]');
      await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Undo');
      totalViolations += await runAuditOnPage(page, pourBundle, `removed file (${theme})`);
      await page.keyboard.press('Enter');
      await page.waitForSelector('dialog[open] button[aria-label^="Remove file"]');
      await page.click('dialog[open] button[aria-label="Edit comment"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `comments (${theme})`);
      // The first Escape only ends editing the comment
      await page.keyboard.press('Escape');
      await page.waitForFunction(() =>
        document.activeElement?.matches('button[aria-label="Edit comment"]'),
      );
      await page.click('dialog[open] button[aria-controls$="-list"]');
      await page.waitForSelector('dialog[open] ol li button');
      await page.click('dialog[open] ol li button');
      totalViolations += await runAuditOnPage(page, pourBundle, `earlier versions (${theme})`);
      await closeDialog();
      await page.click('button[title="Filter entries"]');
      await page.waitForSelector('select[aria-label="Filter by person"]');
      await page.waitForSelector('select[aria-label="Filter by votes"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `person filter (${theme})`);

      // 4b2. What visitors with a public link see
      const auditPublic = async (label) => {
        const setTheme = () =>
          page.evaluate((t) => {
            document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
          }, theme);
        await page.goto(`${ORIGIN}${seed.publicPath}`, { waitUntil: 'networkidle2' });
        await setTheme();
        await new Promise((r) => setTimeout(r, 250));
        totalViolations += await runAuditOnPage(page, pourBundle, `${label} (${theme})`);
        await page.goto(`${ORIGIN}/public/gone`, { waitUntil: 'networkidle2' });
        await setTheme();
        await new Promise((r) => setTimeout(r, 250));
        totalViolations += await runAuditOnPage(page, pourBundle, `${label}, revoked (${theme})`);
      };
      await auditPublic('/public');

      // 4c. Settings
      const audit = async (label) => {
        totalViolations += await runAuditOnPage(page, pourBundle, `${label} (${theme})`);
      };
      for (const section of [
        'appearance',
        'notifications',
        'account',
        'tokens',
        'import-export',
        'backups',
        'users',
        'reset',
      ]) {
        await page.goto(`${ORIGIN}/settings/${section}`, { waitUntil: 'networkidle2' });
        await page.evaluate((t) => {
          document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
        }, theme);
        await new Promise((r) => setTimeout(r, 250));
        await audit(`/settings/${section}`);
        if (section === 'tokens') {
          await page.type('#api-token-name', theme);
          await page.select('#api-token-scope', 'calendar');
          await page.click('form:has(#api-token-name) button[type="submit"]');
          await page.waitForSelector('#created-api-token');
          await page.click('button[aria-label="Revoke token Chrome"]');
          await audit('new token');
        } else if (section === 'import-export') {
          await page.$eval('input[data-content-import]', (input) => {
            const file =
              '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://example.com">A</A></DL>';
            const transfer = new DataTransfer();
            transfer.items.add(new File([file], 'bookmarks.html'));
            input.files = transfer.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
          });
          await page.waitForFunction(() =>
            document.querySelector('main')?.textContent.includes('1 link'),
          );
          await audit('import from other apps');
          await page.type(
            'input[aria-label="API key for Trello"]',
            '0123456789abcdef0123456789abcdef',
          );
          await page.click('form:has(input[aria-label="API key for Trello"]) button');
          await page.waitForFunction(() =>
            [...document.querySelectorAll('main button')].some(
              (b) => b.textContent.trim() === 'Import directly from Trello',
            ),
          );
          await page.evaluate(() =>
            [...document.querySelectorAll('main button')]
              .find((b) => b.textContent.trim() === 'Import directly from Trello')
              .click(),
          );
          await page.waitForSelector('main form input[type="password"]');
          await audit('import from Trello');
          // The other theme starts without a key again
          await page.evaluate(() =>
            fetch('/api/admin/trello-key', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: '{"key":null}',
            }),
          );
        } else if (section === 'backups') {
          await page.click('main section button');
          const restore = 'li[data-backup^="matryo-backup-"] button[aria-label^="Restore"]';
          await page.waitForSelector(`${restore}:not([disabled])`, { timeout: 30_000 });
          await audit('list of backups');
          await page.click(restore);
          await page.waitForSelector('dialog[open] input[type="password"]');
          await audit('restore a backup');
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        } else if (section === 'users') {
          await page.waitForSelector('button[aria-label="Delete guest"]');
          await page.click('button[aria-label="Delete guest"]');
          await audit('delete account');
        }
      }

      await page.goto(`${ORIGIN}/boards/${seed.sharedBoardId}`, { waitUntil: 'networkidle2' });
      await page.evaluate((t) => {
        document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
      }, theme);
      await new Promise((r) => setTimeout(r, 250));
      totalViolations += await runAuditOnPage(page, pourBundle, `shared board (${theme})`);
      await page.click('[id^="entry-"] button');
      await page.waitForSelector('dialog[open] input[type="checkbox"]');
      totalViolations += await runAuditOnPage(page, pourBundle, `card details (${theme})`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      await page.click('button[aria-label="Show who has access"]');
      await page.waitForFunction(() =>
        document.querySelector('dialog[open]')?.textContent?.includes('Leave board'),
      );
      totalViolations += await runAuditOnPage(page, pourBundle, `shared with modal (${theme})`);

      // 5. Collection grid
      await page.goto(`${ORIGIN}/boards/${seed.collectionId}`, { waitUntil: 'networkidle2' });
      await page.evaluate((t) => {
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', t);
      }, theme);
      await new Promise((r) => setTimeout(r, 250));
      totalViolations += await runAuditOnPage(page, pourBundle, `collection (${theme})`);

      // 5b. My work
      const auditMyWork = async (label) => {
        await page.goto(`${ORIGIN}/my-work`, { waitUntil: 'networkidle2' });
        await page.evaluate((t) => {
          document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
        }, theme);
        await page.waitForFunction(() => document.querySelectorAll('main section').length === 5);
        await new Promise((r) => setTimeout(r, 250));
        totalViolations += await runAuditOnPage(page, pourBundle, `${label} (${theme})`);
      };
      await auditMyWork('/my-work');

      const auditInbox = async (label) => {
        await page.goto(`${ORIGIN}/inbox`, { waitUntil: 'networkidle2' });
        await page.evaluate((t) => {
          document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
        }, theme);
        await page.waitForSelector('main li');
        await new Promise((r) => setTimeout(r, 250));
        totalViolations += await runAuditOnPage(page, pourBundle, `${label} (${theme})`);
      };
      await auditInbox('/inbox');

      // 5c. Saving what another app has shared
      const auditShare = async (label) => {
        const query = 'title=Shared&url=https://example.com/shared';
        await page.goto(`${ORIGIN}/share?${query}`, { waitUntil: 'networkidle2' });
        await page.evaluate((t) => {
          document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
        }, theme);
        await page.waitForSelector('#share-board');
        await new Promise((r) => setTimeout(r, 250));
        totalViolations += await runAuditOnPage(page, pourBundle, `${label} (${theme})`);
      };
      await auditShare('/share');

      // 6. Mobile viewport + drawer
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle2' });
      await page.evaluate((t) => {
        const meta = document.querySelector('meta[name="color-scheme"]');
        if (meta) meta.setAttribute('content', t);
      }, theme);
      await new Promise((r) => setTimeout(r, 250));
      totalViolations += await runAuditOnPage(page, pourBundle, `/ mobile (${theme})`);
      await auditMyWork('/my-work mobile');
      await auditInbox('/inbox mobile');
      await auditShare('/share mobile');
      await auditPublic('/public mobile');
      await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle2' });

      await page.click('button[aria-label="Open boards sidebar"]');
      await new Promise((r) => setTimeout(r, 150));
      totalViolations += await runAuditOnPage(page, pourBundle, `/ mobile drawer (${theme})`);
      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 80));
      await page.setViewport({ width: 1440, height: 900 });
    }

    console.log(`\nTotal violations: ${totalViolations}\n`);
    if (totalViolations > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
