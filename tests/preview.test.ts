import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createEntry, getBoardDetail, getEntry, updateEntry } from '../src/lib/server/boards.js';
import { openDatabase, ROOT_BOARD_ID } from '../src/lib/server/db.js';
import { decodeHtml, decodeHtmlEntities, parseHead } from '../src/lib/server/html-head.js';
import { fetchBuiltinPreview } from '../src/lib/server/link-preview.js';
import { cachePreviewImage } from '../src/lib/server/preview-images.js';
import { sniffImageExtension } from '../src/lib/server/uploads.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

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
      fill('<title>'),
      fill('<title '),
      `<meta ${'a'.repeat(size)}`,
      `<meta ${' '.repeat(size)}`,
    ]) {
      const start = performance.now();
      parseHead(html);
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
      const db = openDatabase(':memory:');
      const columnId = getBoardDetail(db, ROOT_BOARD_ID).columns[0].id;
      const add = () =>
        createEntry(db, columnId, {
          type: 'link',
          title: 'Link',
          url: 'https://example.com/',
          previewImage: 'https://example.com/a.png',
        });

      const link = add();
      expect(await cachePreviewImage(db, link.id, { dir, fetchImage: async () => PNG })).toBe(true);
      const cached = getEntry(db, link.id);
      expect(cached.previewImage).toMatch(/^\/api\/uploads\/[0-9a-f-]{36}\.png$/);
      expect(cached.revision).toBe(link.revision);

      const notAnImage = add();
      expect(
        await cachePreviewImage(db, notAnImage.id, {
          dir,
          fetchImage: async () => Buffer.from('<svg/>'),
        }),
      ).toBe(false);
      expect(getEntry(db, notAnImage.id).previewImage).toBe('https://example.com/a.png');

      const changed = add();
      const stored = await cachePreviewImage(db, changed.id, {
        dir,
        fetchImage: async () => {
          updateEntry(db, changed.id, { previewImage: null });
          return PNG;
        },
      });
      expect(stored).toBe(false);
      expect(getEntry(db, changed.id).previewImage).toBeNull();
      expect(await fs.readdir(dir)).toHaveLength(1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
