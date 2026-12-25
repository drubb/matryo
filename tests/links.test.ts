import { describe, expect, it, vi } from 'vitest';
import { openDatabase, ROOT_BOARD_ID } from '../src/lib/server/db.js';
import { createEntry, findLinksByUrl, getBoardDetail } from '../src/lib/server/boards.js';
import { getPublicSettings, updateSettings } from '../src/lib/server/settings.js';
import {
  extractYouTubeEmbedUrl,
  fetchBuiltinPreview,
  parseOpenGraphHtml,
} from '../src/lib/server/link-preview.js';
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
    const db = openDatabase(':memory:');
    expect(getPublicSettings(db)).toEqual({ fontSize: 'large', cardLayout: 'standard' });

    expect(updateSettings(db, { fontSize: 'medium', cardLayout: 'detailed' })).toEqual({
      fontSize: 'medium',
      cardLayout: 'detailed',
    });
    expect(getPublicSettings(db)).toEqual({ fontSize: 'medium', cardLayout: 'detailed' });

    updateSettings(db, { fontSize: 'small', cardLayout: 'minimal' });
    expect(getPublicSettings(db)).toEqual({ fontSize: 'small', cardLayout: 'minimal' });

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
    const db = openDatabase(':memory:');
    const root = getBoardDetail(db, ROOT_BOARD_ID);
    const boardEntry = createEntry(db, root.columns[0].id, { type: 'board', title: 'Watchlist' });
    const subDetail = getBoardDetail(db, boardEntry.id);

    const link = createEntry(db, subDetail.columns[0].id, {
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

    const refreshedRoot = getBoardDetail(db, ROOT_BOARD_ID);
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

  it('strips query parameters while preserving YouTube video IDs', () => {
    expect(
      stripQueryParams('https://example.com/article?utm_source=feedly&ref=abc#section'),
    ).toBe('https://example.com/article#section');
    expect(
      stripQueryParams('https://www.youtube.com/watch?v=QFw4BCvtd1Q&feature=youtu.be&t=30'),
    ).toBe('https://www.youtube.com/watch?v=QFw4BCvtd1Q');
    expect(stripQueryParams('https://youtu.be/QFw4BCvtd1Q?si=tracking')).toBe(
      'https://youtu.be/QFw4BCvtd1Q',
    );
  });

  it('finds duplicate links ignoring tracking params and trailing slashes with location breadcrumb', () => {
    const db = openDatabase(':memory:');
    const root = getBoardDetail(db, ROOT_BOARD_ID);
    const col = createEntry(db, root.columns[0].id, {
      type: 'collection',
      title: 'Reading',
    });
    const colDetail = getBoardDetail(db, col.id);
    createEntry(db, colDetail.columns[0].id, {
      type: 'link',
      title: 'Saved Article',
      url: 'https://example.com/posts/hello/',
    });

    const matches = findLinksByUrl(db, 'https://example.com/posts/hello?utm_source=test#top');
    expect(matches).toHaveLength(1);
    expect(matches[0].title).toBe('Saved Article');
    expect(matches[0].location).toBe('Home › To Do › Reading');

    expect(findLinksByUrl(db, 'https://example.com/posts/other')).toEqual([]);
  });
});
