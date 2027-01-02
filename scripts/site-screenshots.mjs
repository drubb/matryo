// Takes the screenshots of the website (site/images/) in every language and theme, from a
// temporary server with demo content. Needs a build.
//
//   node scripts/site-screenshots.mjs              all of them
//   node scripts/site-screenshots.mjs board card   only these views
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';
import { PASSWORD, USERNAME, seedDemo } from './site-demo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'site/images');
/** Each language has its own server, so that both run at the same time. */
const PORTS = { en: 4181, de: 4182 };

/** Widths of the files for each screenshot, for `srcset`. The first has the full resolution. */
const WIDTHS = {
  board: [2400, 1600, 1000],
  nested: [1600, 1000],
  collection: [1600, 1000],
  card: [1600, 1000],
  work: [1600, 1000],
  public: [780, 480],
  phone: [780, 480],
};

const SLOGANS = {
  en: 'Self-hosted Kanban boards that hold more boards',
  de: 'Kanban-Boards zum Selbsthosten, in denen weitere Boards stecken',
};

const views = process.argv.slice(2);
const unknown = views.find((view) => !(view in WIDTHS));
if (unknown) throw new Error(`Unknown view: ${unknown}. Choose from ${Object.keys(WIDTHS)}.`);
const isWanted = (view) => !views.length || views.includes(view);

const findBrowser = () => {
  const found = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/snap/bin/chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].find((file) => file && fs.existsSync(file));
  if (!found) throw new Error('No Chromium found. Set PUPPETEER_EXECUTABLE_PATH to your browser.');
  return found;
};

async function waitForServer(origin) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const res = await fetch(`${origin}/api/auth/status`).catch(() => null);
    if (res?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`The server did not start at ${origin}`);
}

async function open(page, url, { width, height, theme, isPhone = false, fontSize }) {
  await page.setViewport({
    width,
    height,
    deviceScaleFactor: 2,
    isMobile: isPhone,
    hasTouch: isPhone,
  });
  await page.emulateMediaFeatures([
    { name: 'prefers-color-scheme', value: theme },
    { name: 'prefers-reduced-motion', value: 'reduce' },
  ]);
  await page.goto(url, { waitUntil: 'networkidle2' });
  await page.evaluate(async (size) => {
    if (size) document.documentElement.dataset.fontSize = size;
    await document.fonts.ready;
    // Lazy images outside the window would never finish
    const visible = [...document.images].filter(
      (image) => image.getBoundingClientRect().top < window.innerHeight,
    );
    const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
    await Promise.race([timeout, Promise.all(visible.map((i) => i.decode().catch(() => {})))]);
  }, fontSize);
  await new Promise((resolve) => setTimeout(resolve, 300));
}

async function save(page, name, language, theme, clip) {
  const png = await page.screenshot({ clip });
  for (const width of WIDTHS[name]) {
    const file = path.join(OUTPUT, `${name}-${language}-${theme}-${width}.webp`);
    const info = await sharp(png).resize({ width }).webp({ quality: 82, effort: 6 }).toFile(file);
    console.log(`${path.relative(ROOT, file)}  ${info.width}x${info.height}  ${info.size} bytes`);
  }
}

async function takeScreenshots(browser, language) {
  const origin = `http://localhost:${PORTS[language]}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-site-'));
  const server = spawn(process.execPath, [path.join(ROOT, 'build/index.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORTS[language]),
      ORIGIN: origin,
      DATABASE_PATH: path.join(dataDir, 'matryo.db'),
      COOKIE_SECURE: 'false',
      MATRYO_USERNAME: USERNAME,
      MATRYO_PASSWORD: PASSWORD,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const context = await browser.createBrowserContext();

  try {
    await waitForServer(origin);
    const demo = await seedDemo(origin, language);
    const page = await context.newPage();
    await page.setExtraHTTPHeaders({ 'Accept-Language': language });
    const [name, value] = demo.cookie.split('=');
    const session = { name, value, url: origin };

    const cafe = `${origin}/boards/${demo.cafe}`;
    const phone = { width: 390, height: 800, isPhone: true };

    const steps = {
      async board(theme) {
        await open(page, cafe, { width: 1480, height: 925, theme, fontSize: 'small' });
      },
      async nested(theme) {
        const url = `${origin}/boards/${demo.renovation}`;
        await open(page, url, { width: 1240, height: 1000, theme });
        // The whole way down in the sidebar
        await page.evaluate((title) => {
          [...document.querySelectorAll('aside button[aria-label]')]
            .find((b) => b.ariaLabel.includes(title) && b.ariaExpanded !== 'true')
            ?.click();
        }, demo.kitchen);
        await new Promise((resolve) => setTimeout(resolve, 300));
      },
      async collection(theme) {
        const url = `${origin}/boards/${demo.suppliers}`;
        await open(page, url, { width: 1240, height: 900, theme });
      },
      async card(theme) {
        await open(page, cafe, { width: 1000, height: 820, theme });
        await page.evaluate((title) => {
          const buttons = [...document.querySelectorAll('button')];
          buttons.find((b) => b.textContent.includes(title)).click();
        }, demo.party);
        const dialog = await page.waitForSelector('dialog[open]');
        await page.evaluate(() => document.activeElement.blur());
        await new Promise((resolve) => setTimeout(resolve, 800));
        return dialog.boundingBox();
      },
      async work(theme) {
        await open(page, `${origin}/my-work`, { width: 1120, height: 760, theme });
      },
      async phone(theme) {
        await open(page, cafe, { ...phone, height: 640, theme });
      },
      async public(theme) {
        await page.deleteCookie(session);
        await open(page, `${origin}${demo.publicPath}`, { ...phone, theme });
        await page.setCookie(session);
      },
    };

    await page.setCookie(session);
    for (const view of Object.keys(WIDTHS).filter(isWanted)) {
      for (const theme of ['light', 'dark']) {
        const clip = await steps[view](theme);
        await save(page, view, language, theme, clip);
      }
    }
  } finally {
    await context.close();
    const stopped = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await stopped;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

/** The picture that other sites show for a link to the website, made from the screenshots. */
async function takeSocialPreview(browser, language) {
  const read = (file) => fs.readFileSync(path.join(ROOT, 'site', file)).toString('base64');
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630 });
  await page.setContent(`<!doctype html><style>
    @font-face {
      font-family: Plex;
      src: url(data:font/woff2;base64,${read('fonts/ibm-plex-sans.woff2')});
      font-weight: 100 700;
      font-stretch: 75% 100%;
    }
    body { margin: 0; height: 630px; overflow: hidden; background: #f4f5f7; color: #171a21;
      font: 400 30px/1.35 Plex; font-stretch: 90%; }
    header { display: flex; align-items: center; gap: 28px; padding: 44px 60px 34px; }
    header img { width: 92px; }
    h1 { margin: 0; font-size: 56px; line-height: 1.05; letter-spacing: -0.02em; }
    p { margin: 6px 0 0; color: #565d6d; }
    div { margin: 0 60px; padding: 16px 16px 0; border: 2px solid #c9bff7; background: #ece9ff;
      border-radius: 40px 40px 0 0; }
    div div { margin: 0; background: #dcd6ff; border-color: #a699ff; border-radius: 26px 26px 0 0; }
    div img { display: block; width: 100%; border-radius: 12px 12px 0 0; }
  </style>
  <header>
    <img src="data:image/svg+xml;base64,${read('favicon.svg')}" alt="">
    <section><h1>Matryo</h1><p>${SLOGANS[language]}</p></section>
  </header>
  <div><div><img src="data:image/webp;base64,${read(`images/board-${language}-light-2400.webp`)}" alt=""></div></div>`);
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot();
  await sharp(png)
    .jpeg({ quality: 86 })
    .toFile(path.join(OUTPUT, `social-${language}.jpg`));
  await page.close();
}

fs.mkdirSync(OUTPUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: findBrowser(),
  headless: true,
  args: [
    '--no-sandbox',
    '--hide-scrollbars',
    // A mouse, or else the app shows the buttons for touch screens
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  ],
  protocolTimeout: 30_000,
});
try {
  await Promise.all(Object.keys(PORTS).map((language) => takeScreenshots(browser, language)));
  if (isWanted('board')) {
    for (const language of Object.keys(PORTS)) await takeSocialPreview(browser, language);
  }
} finally {
  await browser.close();
}
