import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createEntry, getBoardDetail, getEntry, updateEntry } from '../src/lib/server/boards.js';
import { ROOT_BOARD_ID } from '../src/lib/server/access.js';
import { openTestDb } from './helpers.js';
import {
  decodeHtml,
  decodeHtmlEntities,
  parseHead,
  parseIconLinks,
} from '../src/lib/server/html-head.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { repairIco } from '../src/lib/server/ico.js';
import { fetchBuiltinPreview } from '../src/lib/server/link-preview.js';
import { cachePreviewImage, queueRemotePreviewImages } from '../src/lib/server/preview-images.js';
import {
  cleanupSiteIcons,
  getSiteIcon,
  isPlainSvg,
  siteOrigin,
} from '../src/lib/server/site-icons.js';
import { sniffImageExtension } from '../src/lib/server/image-type.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function htmlResponse(body: Uint8Array, contentType: string) {
  return vi.fn(
    async () => new Response(body as BodyInit, { headers: { 'content-type': contentType } }),
  ) as unknown as typeof fetch;
}

describe('link preview parsing', () => {
  it('decodes named entities once', () => {
    expect(decodeHtmlEntities('M&uuml;ller &amp; &Ouml;l &ndash; 5&nbsp;&euro;')).toBe(
      'Müller & Öl \u2013 5\u00a0€',
    );
    expect(decodeHtmlEntities('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;');
    expect(decodeHtmlEntities('&#8220;x&#x201D; &#150; &unknown; &#0;')).toBe(
      '\u201cx\u201d \u2013 &unknown; ',
    );
  });

  it('reads the charset from the header, the meta tag, or the bytes', async () => {
    const page = (meta: string) =>
      Buffer.from(`<head>${meta}<title>Müller Straße</title></head>`, 'latin1');
    const fromHeader = await fetchBuiltinPreview(
      'https://example.com/a',
      htmlResponse(page(''), 'text/html; charset=ISO-8859-1'),
      true,
    );
    const fromMeta = await fetchBuiltinPreview(
      'https://example.com/a',
      htmlResponse(page('<meta charset="iso-8859-1">'), 'text/html'),
      true,
    );
    const guessed = await fetchBuiltinPreview(
      'https://example.com/a',
      htmlResponse(page(''), 'text/html'),
      true,
    );
    expect([fromHeader.title, fromMeta.title, guessed.title]).toEqual(
      Array.from({ length: 3 }, () => 'Müller Straße'),
    );
    expect(decodeHtml(Buffer.from('Grüße 日本'), 'text/html')).toBe('Grüße 日本');
    expect(decodeHtml(Buffer.from('Grüße').subarray(0, 3), 'text/html')).toBe('Gr');
    expect(decodeHtml(Buffer.from('ok'), 'text/html; charset=nonsense')).toBe('ok');
  });

  it('handles unusual attribute syntax', () => {
    const { meta, title } = parseHead(
      `<META content='He said "hi" > ok' property=og:title />
       <meta name=description content=it's>
       <title data-x="a>b">T &amp; T</title>`,
    );
    expect(meta.get('og:title')).toBe('He said "hi" > ok');
    expect(meta.get('description')).toBe("it's");
    expect(title).toBe('T & T');
  });

  it('parses malformed markup in linear time', () => {
    const size = 1024 * 1024;
    const fill = (part: string) => part.repeat(Math.floor(size / part.length));
    for (const html of [
      fill('<meta '),
      fill('<meta "'),
      fill('<meta a="'),
      fill('<link '),
      fill('<link rel=icon href=a>'),
      fill('<base a="'),
      fill('<title>'),
      fill('<title '),
      `<meta ${'a'.repeat(size)}`,
      `<meta ${' '.repeat(size)}`,
    ]) {
      const start = performance.now();
      parseHead(html);
      parseIconLinks(html, 'https://example.com/');
      expect(performance.now() - start, html.slice(0, 12)).toBeLessThan(1000);
    }
  });
});

describe('preview image cache', () => {
  it('detects image types by content', () => {
    expect(sniffImageExtension(PNG)).toBe('png');
    expect(sniffImageExtension(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImageExtension(Buffer.from('\0\0\0\x20ftypavif'))).toBe('avif');
    expect(sniffImageExtension(Buffer.from('<svg onload="x">'))).toBeNull();
    expect(sniffImageExtension(new Uint8Array())).toBeNull();
  });

  it('stores a copy, leaves the revision alone, and discards results for changed entries', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matryo-previews-'));
    try {
      const { db, me } = openTestDb();
      const columnId = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
      const add = () =>
        createEntry(db, me, columnId, {
          type: 'link',
          title: 'Link',
          url: 'https://example.com/',
          previewImage: 'https://example.com/a.png',
        });

      const link = add();
      expect(await cachePreviewImage(db, link.id, { dir, fetchImage: async () => PNG })).toBe(true);
      const cached = getEntry(db, me, link.id);
      expect(cached.previewImage).toMatch(/^\/api\/uploads\/[0-9a-f-]{36}\.webp$/);
      expect(cached.revision).toBe(link.revision);

      const notAnImage = add();
      expect(
        await cachePreviewImage(db, notAnImage.id, {
          dir,
          fetchImage: async () => Buffer.from('<svg/>'),
        }),
      ).toBe(false);
      expect(getEntry(db, me, notAnImage.id).previewImage).toBe('https://example.com/a.png');

      const changed = add();
      const stored = await cachePreviewImage(db, changed.id, {
        dir,
        fetchImage: async () => {
          updateEntry(db, me, changed.id, { previewImage: null });
          return PNG;
        },
      });
      expect(stored).toBe(false);
      expect(getEntry(db, me, changed.id).previewImage).toBeNull();
      expect(await fs.readdir(dir)).toHaveLength(1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('site icons', () => {
  const ICO = Buffer.from('000001000100101000000100', 'hex');
  const HOUR = 60 * 60 * 1000;

  async function withDir(run: (dir: string) => Promise<void>) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'matryo-icons-'));
    try {
      await run(dir);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  it('accepts only web addresses and reduces them to the origin', () => {
    expect(siteOrigin('https://user:pw@example.com:8443/a?b=1')).toBe('https://example.com:8443');
    expect(siteOrigin('javascript:alert(1)')).toBeNull();
    expect(siteOrigin('file:///etc/passwd')).toBeNull();
    expect(siteOrigin('')).toBeNull();
  });

  it('downloads an icon once and then serves the local copy', () =>
    withDir(async (dir) => {
      const fetchImage = vi.fn(async () => ICO);
      const both = await Promise.all([
        getSiteIcon('https://once.example', { dir, fetchImage }),
        getSiteIcon('https://once.example', { dir, fetchImage }),
      ]);
      const later = await getSiteIcon('https://once.example', { dir, fetchImage });
      for (const icon of [...both, later]) {
        expect(icon).toMatchObject({ kind: 'icon', contentType: 'image/x-icon' });
      }
      expect(fetchImage).toHaveBeenCalledTimes(1);
      expect(fetchImage).toHaveBeenCalledWith('https://once.example/favicon.ico');
      expect(await fs.readdir(dir)).toHaveLength(1);
    }));

  it('stores nothing for a response that is no image and retries after an hour', () =>
    withDir(async (dir) => {
      const fetchImage = vi.fn(async () => Buffer.from('<html>Not found</html>'));
      const fetchPage = async (url: string) => ({ url, html: '<link rel=icon href=data:,>' });
      const get = (now: number) =>
        getSiteIcon('https://none.example', { dir, fetchImage, fetchPage, now });
      expect(await get(0)).toEqual({ kind: 'none' });
      expect(await get(HOUR - 1)).toEqual({ kind: 'none' });
      expect(fetchImage).toHaveBeenCalledTimes(1);
      await get(HOUR);
      expect(fetchImage).toHaveBeenCalledTimes(2);
      expect(await fs.readdir(dir)).toHaveLength(0);
    }));

  it('lists declared icons, best size first', () => {
    const html = `
      <link rel="stylesheet" href="/style.css">
      <link rel="mask-icon" href="/mask.png">
      <link rel="apple-touch-icon" sizes="180x180" href="/touch.png">
      <link rel="icon" type="image/svg+xml" href="/icon">
      <link rel="icon" href="/icon.svg?v=2">
      <link rel="icon" href="data:,">
      <link rel="icon" sizes="16x16" href="/16.png">
      <LINK REL="Shortcut Icon" HREF="assets/icon.ico?a=1&amp;b=2">
      <link rel="icon" sizes="192x192" href="/192.png">
      <link rel="icon" sizes="16x16 48x48" href="//cdn.example/48.png">`;
    expect(parseIconLinks(html, 'https://example.com/en/')).toEqual([
      'https://cdn.example/48.png',
      'https://example.com/192.png',
      'https://example.com/en/assets/icon.ico?a=1&b=2',
      'https://example.com/icon',
      'https://example.com/icon.svg?v=2',
      'https://example.com/16.png',
      'https://example.com/touch.png',
    ]);
    expect(
      parseIconLinks('<base href="/app/"><link rel=icon href=i.png>', 'https://example.com/x/y'),
    ).toEqual(['https://example.com/app/i.png']);
  });

  it('uses the icon named in the page when /favicon.ico is missing', () =>
    withDir(async (dir) => {
      const fetchImage = vi.fn(async (url: string) => {
        if (url !== 'https://www.declared.example/b.png') throw new Error('HTTP 404');
        return PNG;
      });
      const fetchPage = vi.fn(async () => ({
        url: 'https://www.declared.example/',
        html: '<link rel=icon sizes=32x32 href=/a.png><link rel=icon href=/b.png>',
      }));
      const get = () => getSiteIcon('https://declared.example', { dir, fetchImage, fetchPage });
      expect(await get()).toMatchObject({ kind: 'icon', contentType: 'image/png' });
      expect(await get()).toMatchObject({ kind: 'icon' });
      expect(fetchImage.mock.calls.map(([url]) => url)).toEqual([
        'https://declared.example/favicon.ico',
        'https://www.declared.example/a.png',
        'https://www.declared.example/b.png',
      ]);
      expect(fetchPage).toHaveBeenCalledTimes(1);
    }));

  it('drops damaged images from an ICO file and keeps the intact ones', () =>
    withDir(async (dir) => {
      const bitmap = (width: number, height: number) => {
        const data = Buffer.alloc(48, 7);
        data.writeUInt32LE(40, 0);
        data.writeInt32LE(width, 4);
        data.writeInt32LE(height * 2, 8);
        return data;
      };
      const png = (width: number, height: number) => {
        const data = Buffer.alloc(40, 9);
        PNG.copy(data);
        data.writeUInt32BE(width, 16);
        data.writeUInt32BE(height, 20);
        return data;
      };
      const ico = (...images: Array<[listed: number, data: Buffer]>) => {
        const header = Buffer.from([0, 0, 1, 0, images.length, 0]);
        let offset = 6 + images.length * 16;
        const entries = images.map(([listed, data]) => {
          const entry = Buffer.alloc(16);
          entry[0] = entry[1] = listed % 256;
          entry.writeUInt32LE(data.length, 8);
          entry.writeUInt32LE(offset, 12);
          offset += data.length;
          return entry;
        });
        return Buffer.concat([header, ...entries, ...images.map(([, data]) => data)]);
      };

      // Like a real file whose bitmaps are listed as 256 x 256 but contain other sizes
      const damaged = ico([256, bitmap(172, 276)], [256, png(256, 256)], [256, bitmap(256, 328)]);
      const repaired = ico([256, png(256, 256)]);
      expect(Buffer.from(repairIco(damaged))).toEqual(repaired);

      const cutOff = ico([32, bitmap(32, 32)], [16, bitmap(16, 16)]).subarray(0, -1);
      expect(Buffer.from(repairIco(cutOff))).toEqual(ico([32, bitmap(32, 32)]));

      const intact = ico([16, bitmap(16, 16)], [32, bitmap(32, 32)], [256, png(512, 512)]);
      const hopeless = ico([256, bitmap(172, 276)]);
      for (const file of [intact, hopeless, ICO, ICO.subarray(0, 4), Buffer.alloc(0)]) {
        expect(repairIco(file)).toBe(file);
      }

      // Icons stored before this repair existed are fixed when they are read.
      const get = () =>
        getSiteIcon('https://ico.example', { dir, fetchImage: async () => repaired });
      await get();
      const [name] = await fs.readdir(dir);
      await fs.writeFile(path.join(dir, name), damaged);
      const icon = await get();
      expect(icon.kind === 'icon' && Buffer.from(icon.bytes)).toEqual(repaired);
    }));

  it('accepts plain SVG icons and refuses active content', () =>
    withDir(async (dir) => {
      const svg = (inner: string, before = '', attrs = '') =>
        Buffer.from(`${before}<svg xmlns="http://www.w3.org/2000/svg"${attrs}>${inner}</svg>`);
      const plain = [
        svg('<path d="M0 0h9v9z"/>'),
        svg('<style>@media (prefers-color-scheme: dark) { path { fill: #fff } }</style>'),
        svg('', '\ufeff<?xml version="1.0"?>\n<!-- a > b -->\n<!DOCTYPE svg PUBLIC "x" "y">\n'),
      ];
      const refused = [
        svg('<script>alert(1)</script>'),
        svg('<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>'),
        svg('', '', ' onload="alert(1)"'),
        svg('<foreignObject><p>HTML</p></foreignObject>'),
        svg('&a;', '<!DOCTYPE svg [<!ENTITY a "b">]>'),
        svg('<path/>'.repeat(50_000)),
        Buffer.from(svg('').toString(), 'utf16le'),
        Buffer.from('<html><svg xmlns="http://www.w3.org/2000/svg"></svg></html>'),
        Buffer.from('<!-- '),
        Buffer.from(''),
      ];
      for (const bytes of plain) expect(isPlainSvg(bytes), bytes.toString()).toBe(true);
      for (const bytes of refused) {
        expect(isPlainSvg(bytes), bytes.toString().slice(0, 80)).toBe(false);
      }

      const start = performance.now();
      isPlainSvg(Buffer.from('<!---->'.repeat(37_000)));
      expect(performance.now() - start).toBeLessThan(1000);

      const icon = await getSiteIcon('https://svg.example', {
        dir,
        fetchImage: async () => plain[0],
      });
      expect(icon).toMatchObject({ kind: 'icon', contentType: 'image/svg+xml; charset=utf-8' });
    }));

  it('never contacts private networks from the server', () =>
    withDir(async (dir) => {
      for (const origin of ['http://192.168.1.1', 'http://localhost:3000', 'http://[::1]']) {
        expect(await getSiteIcon(origin, { dir })).toEqual({ kind: 'private' });
      }
    }));

  it('deletes only icons of sites that are no longer linked', () =>
    withDir(async (dir) => {
      const { db, me } = openTestDb();
      const columnId = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
      createEntry(db, me, columnId, { type: 'link', title: 'L', url: 'https://kept.example/page' });
      const fetchImage = vi.fn(async () => ICO);
      await getSiteIcon('https://kept.example', { dir, fetchImage });
      await getSiteIcon('https://gone.example', { dir, fetchImage });

      expect(await cleanupSiteIcons(db, { dir })).toBe(0);
      expect(await cleanupSiteIcons(db, { dir, now: Date.now() + 25 * HOUR })).toBe(1);
      fetchImage.mockClear();
      await getSiteIcon('https://kept.example', { dir, fetchImage });
      expect(fetchImage).not.toHaveBeenCalled();
    }));

  it('copies remote preview images of imported links', () =>
    withDir(async (dir) => {
      const { db: source, me } = openTestDb();
      const columnId = getBoardDetail(source, me, ROOT_BOARD_ID).columns[0].id;
      const link = createEntry(source, me, columnId, {
        type: 'link',
        title: 'Imported',
        url: 'https://example.com/',
        previewImage: 'https://example.com/a.png',
      });
      const { db: target, me: other } = openTestDb();
      const file = JSON.parse(JSON.stringify(exportWorkspace(source, me)));
      importWorkspace(target, other, file);
      expect(getEntry(target, other, link.id).previewImage).toBe('https://example.com/a.png');

      await queueRemotePreviewImages(target, { dir, fetchImage: async () => PNG });
      expect(getEntry(target, other, link.id).previewImage).toMatch(/^\/api\/uploads\/.+\.webp$/);
    }));
});
