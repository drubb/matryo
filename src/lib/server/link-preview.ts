import dns from 'node:dns/promises';
import net from 'node:net';
import type { LinkPreview } from '#lib/types.js';
import { DomainError } from './boards.js';

function safeHttpUrl(value: unknown, base?: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = base ? new URL(value.trim(), base) : new URL(value.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new DomainError(400, 'Invalid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new DomainError(400, 'Only http:// and https:// URLs are supported');
  }
  const hostname = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new DomainError(400, 'Local/private URLs cannot be fetched');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new DomainError(400, 'Local/private URLs cannot be fetched');
    }
    return u;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      throw new DomainError(400, 'URL resolves to a private or unreachable address');
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    throw new DomainError(502, `Could not resolve hostname: ${hostname}`);
  }
  return u;
}

/** Extracts a YouTube video ID from common YouTube URL formats and returns a privacy-enhanced embed URL. */
export function extractYouTubeEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let videoId: string | null = null;

    if (host === 'youtu.be') {
      videoId = u.pathname.slice(1).split('/')[0] || null;
    } else if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (u.pathname === '/watch') {
        videoId = u.searchParams.get('v');
      } else if (
        u.pathname.startsWith('/embed/') ||
        u.pathname.startsWith('/shorts/') ||
        u.pathname.startsWith('/live/')
      ) {
        videoId = u.pathname.split('/')[2] || null;
      }
    }

    if (videoId && /^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
      return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

function extractVimeoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'vimeo.com') {
      const m = u.pathname.match(/^\/(\d+)/);
      return m ? m[1] : null;
    }
    if (host === 'player.vimeo.com') {
      const m = u.pathname.match(/^\/video\/(\d+)/);
      return m ? m[1] : null;
    }
  } catch {
    // ignore
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function extractMetaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  const metaRegex = /<meta\s+([^>]*?)>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = match[1];
    const keyMatch = attrs.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i);
    const contentMatch = attrs.match(/content\s*=\s*["']([^"']*)["']/i);
    if (keyMatch && contentMatch) {
      const key = keyMatch[1].trim().toLowerCase();
      if (!tags.has(key)) {
        tags.set(key, decodeHtmlEntities(contentMatch[1].trim()));
      }
    }
  }
  return tags;
}

function cleanMetaText(value: string): string {
  if (!value.includes('||')) return value.trim();
  const parts = value
    .split('||')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[0] ?? '';
}

function pickFirstImageUrl(value: string | null, base: string): string | null {
  if (!value) return null;
  const candidates = value
    .split('||')
    .map((p) => safeHttpUrl(p, base))
    .filter((u): u is string => Boolean(u));
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Prefer candidates with an explicit image extension, otherwise non-root path
  const withExt = candidates.find((u) => {
    try {
      return /\.(jpe?g|png|webp|gif|avif|svg)$/i.test(new URL(u).pathname);
    } catch {
      return false;
    }
  });
  if (withExt) return withExt;

  const nonRoot = candidates.find((u) => {
    try {
      return new URL(u).pathname.length > 1;
    } catch {
      return false;
    }
  });
  return nonRoot ?? candidates[0];
}

export function parseOpenGraphHtml(targetUrl: string, html: string): LinkPreview {
  const meta = extractMetaTags(html);
  let fallbackHost: string | null = null;
  try {
    fallbackHost = new URL(targetUrl).hostname.replace(/^www\./, '');
  } catch {
    fallbackHost = null;
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitleTag = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const title = cleanMetaText(
    meta.get('og:title') ||
      meta.get('twitter:title') ||
      rawTitleTag ||
      fallbackHost ||
      targetUrl,
  ).slice(0, 200);

  const description = cleanMetaText(
    meta.get('og:description') ||
      meta.get('twitter:description') ||
      meta.get('description') ||
      '',
  ).slice(0, 10000);

  const siteName = cleanMetaText(meta.get('og:site_name') || fallbackHost || '').slice(0, 120) || null;
  const rawImage = meta.get('og:image:secure_url') || meta.get('og:image') || meta.get('twitter:image') || null;
  const previewImage = pickFirstImageUrl(rawImage, targetUrl);
  const embedUrl =
    extractYouTubeEmbedUrl(targetUrl) ??
    (() => {
      const vimeoId = extractVimeoId(targetUrl);
      return vimeoId ? `https://player.vimeo.com/video/${vimeoId}` : null;
    })();

  return {
    url: targetUrl,
    title,
    description,
    previewImage,
    siteName,
    embedUrl,
  };
}

const MAX_HTML_BYTES = 1024 * 1024; // 1 MB cap

export async function fetchBuiltinPreview(
  targetUrl: string,
  fetchFn: typeof fetch = fetch,
  skipDnsCheck = false,
): Promise<LinkPreview> {
  if (!skipDnsCheck) {
    await assertPublicHttpUrl(targetUrl);
  }

  // 1) YouTube oEmbed
  const ytEmbed = extractYouTubeEmbedUrl(targetUrl);
  if (ytEmbed) {
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`;
      const res = await fetchFn(oembedUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          title?: unknown;
          author_name?: unknown;
          thumbnail_url?: unknown;
        };
        return {
          url: targetUrl,
          title:
            typeof data.title === 'string' && data.title.trim()
              ? data.title.trim().slice(0, 200)
              : 'YouTube Video',
          description:
            typeof data.author_name === 'string' && data.author_name.trim()
              ? data.author_name.trim()
              : '',
          previewImage: safeHttpUrl(data.thumbnail_url),
          siteName: 'YouTube',
          embedUrl: ytEmbed,
        };
      }
    } catch {
      // fall through to Open Graph HTML fetch
    }
  }

  // 2) Vimeo oEmbed
  const vimeoId = extractVimeoId(targetUrl);
  if (vimeoId) {
    try {
      const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(targetUrl)}`;
      const res = await fetchFn(oembedUrl, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          title?: unknown;
          description?: unknown;
          author_name?: unknown;
          thumbnail_url?: unknown;
        };
        return {
          url: targetUrl,
          title:
            typeof data.title === 'string' && data.title.trim()
              ? data.title.trim().slice(0, 200)
              : 'Vimeo Video',
          description:
            typeof data.description === 'string'
              ? data.description.trim().slice(0, 10000)
              : typeof data.author_name === 'string'
                ? data.author_name.trim()
                : '',
          previewImage: safeHttpUrl(data.thumbnail_url),
          siteName: 'Vimeo',
          embedUrl: `https://player.vimeo.com/video/${vimeoId}`,
        };
      }
    } catch {
      // fall through to Open Graph HTML fetch
    }
  }

  // 3) Direct Open Graph / meta tag fetch
  let res: Response;
  try {
    res = await fetchFn(targetUrl, {
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'User-Agent': 'MatryoLinkPreview/1.0',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Connection failed';
    throw new DomainError(502, `Could not fetch URL: ${reason}`);
  }

  if (!res.ok) {
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      throw new DomainError(
        502,
        `Target site blocked automated preview fetch (HTTP ${res.status}). You can add the link manually instead.`,
      );
    }
    throw new DomainError(502, `Target site responded with HTTP ${res.status}`);
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
    let host = targetUrl;
    try {
      host = new URL(targetUrl).hostname.replace(/^www\./, '');
    } catch {
      // keep raw URL
    }
    return {
      url: targetUrl,
      title: host,
      description: '',
      previewImage: null,
      siteName: host,
      embedUrl: ytEmbed,
    };
  }

  const reader = res.body?.getReader();
  let html = '';
  if (reader) {
    const decoder = new TextDecoder();
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (totalBytes >= MAX_HTML_BYTES || html.toLowerCase().includes('</head>')) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    html += decoder.decode();
  } else {
    html = (await res.text()).slice(0, MAX_HTML_BYTES);
  }

  return parseOpenGraphHtml(res.url || targetUrl, html);
}

/**
 * Fetches link metadata using the built-in oEmbed & Open Graph fetcher.
 */
export async function fetchLinkPreview(
  targetUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<LinkPreview> {
  return fetchBuiltinPreview(targetUrl, fetchFn);
}
