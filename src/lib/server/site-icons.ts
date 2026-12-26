import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parseIconLinks } from './html-head.js';
import { repairIco } from './ico.js';
import { fetchPageHead, fetchRemoteImage, PrivateAddressError } from './link-preview.js';
import { getUploadsDir, sniffImageExtension } from './uploads.js';

const RETRY_AFTER_MS = 60 * 60 * 1000; // 1 hour
const MAX_DECLARED_ICONS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const MAX_SVG_BYTES = 256 * 1024; // 256 KB

const MIME_BY_TYPE: Record<string, string> = {
  ico: 'image/x-icon',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  // The explicit charset overrides an encoding declared in the file, which could hide markup.
  svg: 'image/svg+xml; charset=utf-8',
};

export type SiteIcon =
  | { kind: 'icon'; bytes: Uint8Array; contentType: string }
  | { kind: 'none' }
  /** The site is in a private network. The server must not fetch it, only the browser can. */
  | { kind: 'private' };

interface SiteIconOptions {
  dir?: string;
  fetchImage?: (url: string) => Promise<Uint8Array>;
  fetchPage?: (url: string) => Promise<{ url: string; html: string }>;
  now?: number;
}

const inFlight = new Map<string, Promise<SiteIcon>>();
const retryAt = new Map<string, number>();

/** Icons are a cache that can be downloaded again, so they stay out of `uploads/` and exports. */
export function getSiteIconsDir(): string {
  return path.join(path.dirname(getUploadsDir()), 'site-icons');
}

/** Returns the origin of an HTTP(S) address, or null. */
export function siteOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

function iconFilename(origin: string): string {
  return crypto.createHash('sha256').update(origin).digest('hex');
}

const ACTIVE_SVG_CONTENT = /<(?:[\w.-]+:)?(?:script|foreignObject|iframe)|\son\w+\s*=|<!ENTITY/i;

/**
 * Accepts plain SVG images and refuses files with scripts, event handlers, embedded HTML, or entity
 * declarations. This is only the second line of defense. Browsers do not run scripts in an `<img>`,
 * and `/api/site-icon` sends a sandbox policy in case somebody opens the address directly.
 */
export function isPlainSvg(bytes: Uint8Array): boolean {
  if (bytes.byteLength > MAX_SVG_BYTES) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trimStart();
  } catch {
    return false;
  }
  // Skip the XML declaration, comments, and doctype before the root element.
  while (!/^<svg[\s>]/.test(text)) {
    const close = text.startsWith('<!--')
      ? '-->'
      : text.startsWith('<?')
        ? '?>'
        : /^<!doctype\s/i.test(text)
          ? '>'
          : null;
    const end = close ? text.indexOf(close) : -1;
    if (!close || end === -1) return false;
    text = text.slice(end + close.length).trimStart();
  }
  return text.includes('http://www.w3.org/2000/svg') && !ACTIVE_SVG_CONTENT.test(text);
}

function toIcon(bytes: Uint8Array): SiteIcon | null {
  const isIco = Buffer.from(bytes.subarray(0, 4)).toString('hex') === '00000100';
  const type = isIco ? 'ico' : (sniffImageExtension(bytes) ?? (isPlainSvg(bytes) ? 'svg' : null));
  if (!type) return null;
  return {
    kind: 'icon',
    bytes: isIco ? repairIco(bytes) : bytes,
    contentType: MIME_BY_TYPE[type],
  };
}

/** Tries the usual address first, then the icons named in the HTML of the site's home page. */
async function downloadIcon(origin: string, options: SiteIconOptions): Promise<SiteIcon> {
  const fetchImage = options.fetchImage ?? fetchRemoteImage;
  const defaultUrl = `${origin}/favicon.ico`;
  try {
    const icon = toIcon(await fetchImage(defaultUrl));
    if (icon) return icon;
  } catch (err) {
    // A public site that redirects into a private network counts as having no icon.
    if (err instanceof PrivateAddressError && err.origin === origin) return { kind: 'private' };
  }

  const page = await (options.fetchPage ?? fetchPageHead)(`${origin}/`).catch(() => null);
  if (!page) return { kind: 'none' };
  const declared = parseIconLinks(page.html, page.url).filter((url) => url !== defaultUrl);
  for (const url of declared.slice(0, MAX_DECLARED_ICONS)) {
    try {
      const icon = toIcon(await fetchImage(url));
      if (icon) return icon;
    } catch {
      // Try the next one
    }
  }
  return { kind: 'none' };
}

async function loadSiteIcon(origin: string, options: SiteIconOptions): Promise<SiteIcon> {
  const dir = options.dir ?? getSiteIconsDir();
  const file = path.join(dir, iconFilename(origin));
  const now = options.now ?? Date.now();

  const stored = await fs.readFile(file).catch(() => null);
  const storedIcon = stored && toIcon(stored);
  if (storedIcon) return storedIcon;
  if ((retryAt.get(file) ?? 0) > now) return { kind: 'none' };

  const icon = await downloadIcon(origin, options);
  if (icon.kind === 'none') retryAt.set(file, now + RETRY_AFTER_MS);
  if (icon.kind !== 'icon') return icon;

  try {
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmp, icon.bytes);
    await fs.rename(tmp, file);
  } catch (err) {
    console.error('[matryo] Could not store a site icon:', err);
  }
  return icon;
}

/** Returns a site's icon from the local copy, downloading it the first time. */
export function getSiteIcon(origin: string, options: SiteIconOptions = {}): Promise<SiteIcon> {
  const running = inFlight.get(origin);
  if (running) return running;
  const load = loadSiteIcon(origin, options).finally(() => inFlight.delete(origin));
  inFlight.set(origin, load);
  return load;
}

/** Deletes icons of sites that no link points to anymore, once they are a day old. */
export async function cleanupSiteIcons(
  db: DatabaseSync,
  options: { dir?: string; now?: number } = {},
): Promise<number> {
  const dir = options.dir ?? getSiteIconsDir();
  const now = options.now ?? Date.now();
  for (const [file, time] of retryAt) {
    if (time <= now) retryAt.delete(file);
  }

  const files = await fs.readdir(dir).catch(() => [] as string[]);
  if (files.length === 0) return 0;
  const rows = db.prepare('SELECT url FROM entries WHERE url IS NOT NULL').all() as Array<{
    url: string;
  }>;
  const used = new Set<string>();
  for (const row of rows) {
    const origin = siteOrigin(row.url);
    if (origin) used.add(iconFilename(origin));
  }

  let deleted = 0;
  for (const name of files) {
    if (used.has(name)) continue;
    const file = path.join(dir, name);
    try {
      if (now - (await fs.stat(file)).mtimeMs < DAY_MS) continue;
      await fs.unlink(file);
      deleted++;
    } catch {
      // Ignore files that were removed in the meantime
    }
  }
  return deleted;
}

let cleanupScheduled = false;

export function scheduleSiteIconCleanup(db: DatabaseSync): void {
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  const run = () => {
    void cleanupSiteIcons(db).catch((err) => {
      console.error('[matryo] Site icon cleanup failed:', err);
    });
  };
  run();
  setInterval(run, DAY_MS).unref?.();
}
