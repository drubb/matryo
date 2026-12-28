import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { migrateAndSeed } from '../src/lib/server/db.js';
import { ROOT_BOARD_ID } from '../src/lib/server/access.js';
import { actorOf, openTestDb } from './helpers.js';
import { createEntry, getBoardDetail } from '../src/lib/server/boards.js';
import { listFavorites } from '../src/lib/server/favorites.js';
import { findLinksByUrl } from '../src/lib/server/link-lookup.js';
import { getPublicSettings, updateSettings } from '../src/lib/server/settings.js';
import {
  extractYouTubeEmbedUrl,
  fetchBuiltinPreview,
  isPrivateIp,
  parseOpenGraphHtml,
} from '../src/lib/server/link-preview.js';
import { cleanupOrphanedUploads } from '../src/lib/server/uploads.js';
import { stripQueryParams } from '../src/lib/url.js';

describe('link entries, settings, and previews', () => {
  it('extracts privacy-enhanced YouTube embed URLs safely', () => {
    expect(extractYouTubeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
    );
    expect(extractYouTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ?t=42')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
    );
    expect(extractYouTubeEmbedUrl('https://www.youtube.com/shorts/abc123XYZ')).toBe(
      'https://www.youtube-nocookie.com/embed/abc123XYZ?rel=0',
    );
    expect(extractYouTubeEmbedUrl('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });

  it('parses Open Graph metadata and resolves relative image URLs', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <meta property="og:title" content="Docs &amp; Guides" />
          <meta property="og:description" content="Learn &#39;everything&#39;" />
          <meta property="og:image" content="/assets/cover.png" />
          <meta property="og:site_name" content="Example Docs" />
        </head>
      </html>
    `;
    const preview = parseOpenGraphHtml('https://docs.example.com/intro', html);
    expect(preview).toEqual({
      url: 'https://docs.example.com/intro',
      title: 'Docs & Guides',
      description: "Learn 'everything'",
      previewImage: 'https://docs.example.com/assets/cover.png',
      siteName: 'Example Docs',
      embedUrl: null,
    });
  });

  it('persists font size and card layout settings and fetches built-in YouTube oEmbed previews', async () => {
    const { db, me } = openTestDb();
    expect(getPublicSettings(db, me)).toMatchObject({
      fontSize: 'large',
      cardLayout: 'standard',
      singleKeyShortcuts: true,
    });

    expect(updateSettings(db, me, { fontSize: 'medium', cardLayout: 'detailed' })).toMatchObject({
      fontSize: 'medium',
      cardLayout: 'detailed',
      singleKeyShortcuts: true,
    });
    expect(getPublicSettings(db, me)).toMatchObject({ fontSize: 'medium', cardLayout: 'detailed' });

    updateSettings(db, me, { fontSize: 'small', cardLayout: 'minimal' });
    updateSettings(db, me, { singleKeyShortcuts: false });
    expect(getPublicSettings(db, me)).toMatchObject({
      fontSize: 'small',
      cardLayout: 'minimal',
      singleKeyShortcuts: false,
    });

    const ytFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          title: 'Built-in YT',
          author_name: 'Channel',
          thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const ytPreview = await fetchBuiltinPreview(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      ytFetch,
      true,
    );
    expect(ytPreview.title).toBe('Built-in YT');
    expect(ytPreview.siteName).toBe('YouTube');
    expect(ytPreview.embedUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0');
  });

  it('stores link entries in SQLite and counts them in board summaries', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const boardEntry = createEntry(db, me, root.columns[0].id, {
      type: 'board',
      title: 'Watchlist',
    });
    const subDetail = getBoardDetail(db, me, boardEntry.id);

    const link = createEntry(db, me, subDetail.columns[0].id, {
      type: 'link',
      title: 'Svelte 5 Runes',
      description: 'Video overview',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      previewImage: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      siteName: 'YouTube',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0',
    });

    expect(link.type).toBe('link');
    expect(link.embedUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0');

    const refreshedRoot = getBoardDetail(db, me, ROOT_BOARD_ID);
    const tile = refreshedRoot.columns[0].entries.find((e) => e.id === boardEntry.id)!;
    expect(tile.cardCount).toBe(1);
  });

  it('handles ||-delimited Open Graph image and description values', () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Security Updates" />
          <meta property="og:description" content="||Patch notes and process." />
          <meta property="og:image" content="https://example.com||https://example.com/social/cover.jpg?itok=123||/fallback.png" />
        </head>
      </html>
    `;
    const preview = parseOpenGraphHtml('https://example.com/article', html);
    expect(preview.description).toBe('Patch notes and process.');
    expect(preview.previewImage).toBe('https://example.com/social/cover.jpg?itok=123');
  });

  it('strips only tracking query parameters while preserving functional parameters', () => {
    expect(
      stripQueryParams('https://example.com/article?utm_source=feedly&page=2&ref=abc#section'),
    ).toBe('https://example.com/article?page=2&ref=abc#section');
    expect(
      stripQueryParams(
        'https://api.github.com/repos/foo/bar/contents/README.md?ref=dev&utm_source=x',
      ),
    ).toBe('https://api.github.com/repos/foo/bar/contents/README.md?ref=dev');
    expect(stripQueryParams('https://example.com/docs?si=keep&feature=keep')).toBe(
      'https://example.com/docs?si=keep&feature=keep',
    );
    expect(stripQueryParams('https://news.ycombinator.com/item?id=12345&utm_medium=email')).toBe(
      'https://news.ycombinator.com/item?id=12345',
    );
    expect(
      stripQueryParams('https://www.youtube.com/watch?v=QFw4BCvtd1Q&feature=youtu.be&t=30'),
    ).toBe('https://www.youtube.com/watch?v=QFw4BCvtd1Q&t=30');
    expect(stripQueryParams('https://youtu.be/QFw4BCvtd1Q?si=tracking')).toBe(
      'https://youtu.be/QFw4BCvtd1Q',
    );
  });

  it('distinguishes links with different functional query parameters in duplicate lookup', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    createEntry(db, me, root.columns[0].id, {
      type: 'link',
      title: 'HN Post 1',
      url: 'https://news.ycombinator.com/item?id=1',
    });

    expect(
      findLinksByUrl(db, me, 'https://news.ycombinator.com/item?id=1&utm_source=rss'),
    ).toHaveLength(1);
    expect(findLinksByUrl(db, me, 'https://news.ycombinator.com/item?id=2')).toEqual([]);
  });

  it('preserves apostrophes in double-quoted Open Graph values and ignores out-of-range HTML entities', () => {
    const html = `
      <html>
        <head>
          <meta property="og:title" content="It's a test — don't stop now" />
          <meta property="og:description" content="Bad ref: &#99999999999; &#xFFFFFFFF; and good: &#65;" />
          <meta property='twitter:site' content='O"Reilly' />
        </head>
      </html>
    `;
    const preview = parseOpenGraphHtml('https://example.com/post', html);
    expect(preview.title).toBe("It's a test — don't stop now");
    expect(preview.description).toBe('Bad ref:   and good: A');
  });

  it('blocks private, reserved, benchmarking, NAT64, and 6to4 private IP ranges', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('198.18.0.1')).toBe(true);
    expect(isPrivateIp('198.19.255.254')).toBe(true);
    expect(isPrivateIp('224.0.0.1')).toBe(true);
    expect(isPrivateIp('240.0.0.1')).toBe(true);
    expect(isPrivateIp('192.0.2.1')).toBe(true);
    expect(isPrivateIp('64:ff9b::127.0.0.1')).toBe(true);
    expect(isPrivateIp('64:ff9b:1::1')).toBe(true);
    expect(isPrivateIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateIp('2002:7f00:1::1')).toBe(true);
    expect(isPrivateIp('2001:db8::1')).toBe(true);
    expect(isPrivateIp('ff02::1')).toBe(true);
    expect(isPrivateIp('93.184.216.34')).toBe(false);
    expect(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('blocks redirects to private addresses when checking hops', async () => {
    const redirectFetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: 'http://127.0.0.1:8080/secret' },
      }),
    );
    await expect(
      fetchBuiltinPreview('http://93.184.216.34/start', redirectFetch, false),
    ).rejects.toThrow(/Local\/private URLs/);
    expect(redirectFetch).toHaveBeenCalledTimes(1);
    expect(redirectFetch).toHaveBeenCalledWith(
      'http://93.184.216.34/start',
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('skips cleanup on empty DB, trashes orphans with filename timestamps, restores referenced files, and purges after 30 days', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'matryo-uploads-'));
    try {
      const { db, me } = openTestDb();
      const root = getBoardDetail(db, me, ROOT_BOARD_ID);
      const keepName = '11111111-1111-1111-1111-111111111111.png';
      const oldOrphan = '22222222-2222-2222-2222-222222222222.png';
      const freshOrphan = '33333333-3333-3333-3333-333333333333.png';

      const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
      await fs.writeFile(path.join(tmpDir, keepName), 'keep');
      await fs.utimes(path.join(tmpDir, keepName), oldTime, oldTime);
      await fs.writeFile(path.join(tmpDir, oldOrphan), 'trash-me');
      await fs.utimes(path.join(tmpDir, oldOrphan), oldTime, oldTime);
      await fs.writeFile(path.join(tmpDir, freshOrphan), 'fresh');

      // Empty DB (only root board): cleanup must NOT move restored images
      expect(await cleanupOrphanedUploads(db, { dir: tmpDir })).toEqual({
        restored: 0,
        trashed: 0,
        deleted: 0,
      });
      expect((await fs.readdir(tmpDir)).sort()).toEqual([keepName, oldOrphan, freshOrphan].sort());

      createEntry(db, me, root.columns[0].id, {
        type: 'card',
        title: 'Has image',
        description: `![pic](/api/uploads/${keepName})`,
      });

      const now = Date.now();
      // Moves oldOrphan to trash/ with timestamp prefix rather than relying on file mtime
      expect(await cleanupOrphanedUploads(db, { dir: tmpDir, now })).toEqual({
        restored: 0,
        trashed: 1,
        deleted: 0,
      });
      expect((await fs.readdir(tmpDir)).sort()).toEqual([keepName, freshOrphan, 'trash'].sort());
      const trashedNames = await fs.readdir(path.join(tmpDir, 'trash'));
      expect(trashedNames).toEqual([`${now}__${oldOrphan}`]);

      // Even if file mtime is ancient, retention uses the filename timestamp
      const ancient = new Date(now - 90 * 24 * 60 * 60 * 1000);
      await fs.utimes(path.join(tmpDir, 'trash', trashedNames[0]), ancient, ancient);
      expect(await cleanupOrphanedUploads(db, { dir: tmpDir, now: now + 1000 })).toEqual({
        restored: 0,
        trashed: 0,
        deleted: 0,
      });

      // Re-referencing a trashed file restores it back to uploads/
      const reRefCard = createEntry(db, me, root.columns[0].id, {
        type: 'card',
        title: 'Restored image',
        description: `![back](/api/uploads/${oldOrphan})`,
      });
      expect(await cleanupOrphanedUploads(db, { dir: tmpDir, now: now + 2000 })).toEqual({
        restored: 1,
        trashed: 0,
        deleted: 0,
      });
      expect((await fs.readdir(tmpDir)).sort()).toEqual(
        [keepName, oldOrphan, freshOrphan, 'trash'].sort(),
      );

      // Remove reference, trash again, and verify permanent purge after 31 days
      db.prepare('DELETE FROM entries WHERE id = ?').run(reRefCard.id);
      await fs.utimes(path.join(tmpDir, oldOrphan), oldTime, oldTime);
      expect(await cleanupOrphanedUploads(db, { dir: tmpDir, now: now + 3000 })).toEqual({
        restored: 0,
        trashed: 1,
        deleted: 0,
      });
      const thirtyOneDaysLater = now + 31 * 24 * 60 * 60 * 1000;
      expect(await cleanupOrphanedUploads(db, { dir: tmpDir, now: thirtyOneDaysLater })).toEqual({
        restored: 0,
        trashed: 1, // freshOrphan is now >24h old too
        deleted: 1,
      });
      const remainingTrash = await fs.readdir(path.join(tmpDir, 'trash'));
      expect(remainingTrash).toEqual([`${thirtyOneDaysLater}__${freshOrphan}`]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('preserves is_favorite during legacy entries table rebuild migration', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        column_id TEXT,
        type TEXT NOT NULL CHECK (type IN ('card', 'board')),
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        position INTEGER NOT NULL DEFAULT 0,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE columns (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL,
        title TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE users (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users (id, username, password_hash) VALUES (1, 'me', 'x');
      INSERT INTO entries (id, column_id, type, title, is_favorite) VALUES ('root', NULL, 'board', 'Home', 1);
      INSERT INTO columns (id, board_id, title, position) VALUES ('c1', 'root', 'To Do', 0);
      INSERT INTO entries (id, column_id, type, title, is_favorite) VALUES ('card1', 'c1', 'card', 'Starred', 1);
    `);

    migrateAndSeed(db);
    expect(listFavorites(db, actorOf(db)).map((f) => f.id)).toEqual(['root', 'card1']);
  });

  it('finds duplicate links ignoring tracking params and trailing slashes with location breadcrumb', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const col = createEntry(db, me, root.columns[0].id, {
      type: 'collection',
      title: 'Reading',
    });
    const colDetail = getBoardDetail(db, me, col.id);
    createEntry(db, me, colDetail.columns[0].id, {
      type: 'link',
      title: 'Saved Article',
      url: 'https://example.com/posts/hello/',
    });

    const matches = findLinksByUrl(db, me, 'https://example.com/posts/hello?utm_source=test#top');
    expect(matches).toHaveLength(1);
    expect(matches[0].title).toBe('Saved Article');
    expect(matches[0].location).toBe('Home › To Do › Reading');

    expect(findLinksByUrl(db, me, 'https://example.com/posts/other')).toEqual([]);
  });
});
