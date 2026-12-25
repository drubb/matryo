import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { LinkPreview } from '#lib/types.js';
import { deriveEmbedUrl, extractVimeoId, extractYouTubeEmbedUrl } from '#lib/url.js';
import { DomainError } from './boards.js';

export { extractYouTubeEmbedUrl };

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

function isPrivateIpv4Parts(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // Carrier-grade NAT (RFC 6598)
  if (a === 169 && b === 254) return true; // Link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // Private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 192 && b === 168) return true; // Private
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking (RFC 2544)
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved/broadcast
  return false;
}

function expandIpv6(ip: string): number[] | null {
  let clean = ip.toLowerCase().split('%')[0];
  // Handle embedded trailing IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::127.0.0.1)
  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const v4 = clean.slice(lastColon + 1);
    const parts = v4.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((parts[0] << 8) | parts[1]).toString(16);
    const lo = ((parts[2] << 8) | parts[3]).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const sides = clean.split('::');
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(':') : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':') : [];
  if (sides.length === 1 && left.length !== 8) return null;
  if (sides.length === 2 && left.length + right.length > 8) return null;
  const fill = sides.length === 2 ? new Array<string>(8 - left.length - right.length).fill('0') : [];
  const full = [...left, ...fill, ...right];
  if (full.length !== 8) return null;
  const nums = full.map((h) => parseInt(h, 16));
  if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

export function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    return isPrivateIpv4Parts(parts[0], parts[1], parts[2]);
  }
  if (version === 6) {
    const h = expandIpv6(ip);
    if (!h) return true;
    const isAllZero = h.every((n) => n === 0);
    const isLoopback = h.slice(0, 7).every((n) => n === 0) && h[7] === 1;
    if (isAllZero || isLoopback) return true; // :: and ::1
    if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 (unique local)
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
    if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
    if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 documentation
    if (h[0] === 0x2002) {
      // 6to4 embeds IPv4 in h[1], h[2]
      const a = (h[1] >> 8) & 0xff;
      const b = h[1] & 0xff;
      const c = (h[2] >> 8) & 0xff;
      return isPrivateIpv4Parts(a, b, c);
    }
    // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96)
    if (
      h[0] === 0 &&
      h[1] === 0 &&
      h[2] === 0 &&
      h[3] === 0 &&
      h[4] === 0 &&
      (h[5] === 0xffff || h[5] === 0)
    ) {
      const a = (h[6] >> 8) & 0xff;
      const b = h[6] & 0xff;
      const c = (h[7] >> 8) & 0xff;
      return isPrivateIpv4Parts(a, b, c);
    }
    // NAT64 well-known prefix (64:ff9b::/96) and local-use (64:ff9b:1::/48)
    if (h[0] === 0x0064 && h[1] === 0xff9b) {
      if (h[2] === 0x0001) return true;
      if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return true;
    }
    return false;
  }
  return true;
}

interface ResolvedTarget {
  url: URL;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<ResolvedTarget> {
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

  const literalVersion = net.isIP(hostname);
  if (literalVersion === 4 || literalVersion === 6) {
    if (isPrivateIp(hostname)) {
      throw new DomainError(400, 'Local/private URLs cannot be fetched');
    }
    return { url: u, pinnedAddress: hostname, pinnedFamily: literalVersion };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      throw new DomainError(400, 'URL resolves to a private or unreachable address');
    }
    const first = records[0];
    return {
      url: u,
      pinnedAddress: first.address,
      pinnedFamily: first.family === 6 ? 6 : 4,
    };
  } catch (err) {
    if (err instanceof DomainError) throw err;
    throw new DomainError(502, `Could not resolve hostname: ${hostname}`);
  }
}

function safeCodePoint(code: number): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(parseInt(dec, 10)));
}

function parseHtmlAttributes(rawAttrs: string): Map<string, string> {
  const map = new Map<string, string>();
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (!map.has(name)) {
      map.set(name, value);
    }
  }
  return map;
}

function extractMetaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  const metaRegex = /<meta\s+((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = parseHtmlAttributes(match[1]);
    const key = (attrs.get('property') ?? attrs.get('name') ?? '').trim().toLowerCase();
    const content = attrs.get('content');
    if (key && content !== undefined && !tags.has(key)) {
      tags.set(key, decodeHtmlEntities(content.trim()));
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
  const embedUrl = deriveEmbedUrl(targetUrl);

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
const MAX_REDIRECT_HOPS = 5;
const REQUEST_TIMEOUT_MS = 8000;
const REQUEST_HEADERS = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
  'User-Agent': 'MatryoLinkPreview/1.0',
};

interface FetchedPage {
  status: number;
  url: string;
  contentType: string;
  location: string | null;
  readHtml: () => Promise<string>;
}

function pinnedRequest(
  target: ResolvedTarget,
  headers: Record<string, string>,
  deadline: number,
): Promise<FetchedPage> {
  return new Promise((resolve, reject) => {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      reject(new Error('Request timed out'));
      return;
    }

    let settled = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    const clearDeadlineTimer = () => {
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
    };

    const client = target.url.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        protocol: target.url.protocol,
        hostname: target.url.hostname.replace(/^\[|\]$/g, ''),
        port: target.url.port || (target.url.protocol === 'https:' ? 443 : 80),
        path: `${target.url.pathname}${target.url.search}`,
        method: 'GET',
        headers: {
          ...headers,
          Host: target.url.host,
        },
        servername: target.url.hostname.replace(/^\[|\]$/g, ''),
        lookup: (_hostname, opts, cb) => {
          if (typeof opts === 'object' && opts !== null && 'all' in opts && opts.all) {
            cb(null, [{ address: target.pinnedAddress, family: target.pinnedFamily }]);
          } else {
            cb(null, target.pinnedAddress, target.pinnedFamily);
          }
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentTypeHeader = res.headers['content-type'];
        const contentType = Array.isArray(contentTypeHeader)
          ? contentTypeHeader.join(', ')
          : (contentTypeHeader ?? '');
        const locHeader = res.headers.location;
        const location = Array.isArray(locHeader) ? locHeader[0] : (locHeader ?? null);

        const isRedirect = status >= 300 && status < 400 && Boolean(location);
        if (isRedirect) {
          clearDeadlineTimer();
          res.resume();
        }

        let htmlPromise: Promise<string> | null = null;
        let rejectActiveRead: ((err: Error) => void) | null = null;
        const readHtml = (): Promise<string> => {
          if (htmlPromise) return htmlPromise;
          htmlPromise = new Promise<string>((resolveHtml, rejectHtml) => {
            const decoder = new TextDecoder();
            let html = '';
            let totalBytes = 0;
            let finished = false;

            const finish = () => {
              if (finished) return;
              finished = true;
              clearDeadlineTimer();
              rejectActiveRead = null;
              html += decoder.decode();
              resolveHtml(html);
            };

            const fail = (err: Error) => {
              if (finished) return;
              finished = true;
              clearDeadlineTimer();
              rejectActiveRead = null;
              rejectHtml(err);
            };
            rejectActiveRead = fail;

            if (Date.now() >= deadline) {
              res.destroy();
              fail(new Error('Request timed out'));
              return;
            }

            res.on('data', (chunk: Buffer) => {
              if (finished) return;
              if (Date.now() >= deadline) {
                res.destroy();
                fail(new Error('Request timed out'));
                return;
              }
              totalBytes += chunk.byteLength;
              html += decoder.decode(chunk, { stream: true });
              if (totalBytes >= MAX_HTML_BYTES || html.toLowerCase().includes('</head>')) {
                res.destroy();
                finish();
              }
            });
            res.on('end', finish);
            res.on('close', finish);
            res.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
          });
          return htmlPromise;
        };

        // Clear the pre-response timeout timer and re-arm for body reading
        clearDeadlineTimer();
        deadlineTimer = setTimeout(() => {
          const timeoutErr = new Error('Request timed out');
          res.destroy(timeoutErr);
          req.destroy(timeoutErr);
          rejectActiveRead?.(timeoutErr);
        }, Math.max(1, deadline - Date.now()));
        settled = true;
        resolve({
          status,
          url: target.url.toString(),
          contentType,
          location,
          readHtml,
        });
      },
    );

    const onTimeout = () => {
      clearDeadlineTimer();
      const timeoutErr = new Error('Request timed out');
      req.destroy(timeoutErr);
      if (!settled) {
        settled = true;
        reject(timeoutErr);
      }
    };

    req.setTimeout(remainingMs, onTimeout);
    deadlineTimer = setTimeout(onTimeout, remainingMs);
    req.on('error', (err) => {
      clearDeadlineTimer();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    req.end();
  });
}

async function fetchHtmlWithSafeRedirects(
  initialUrl: string,
  fetchFn: typeof fetch,
  skipDnsCheck: boolean,
): Promise<{ status: number; url: string; contentType: string; readHtml: () => Promise<string> }> {
  let currentUrl = initialUrl;
  const usePinned = fetchFn === fetch && !skipDnsCheck;
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new DomainError(502, 'Could not fetch URL: Request timed out');
    }

    let page: FetchedPage;

    if (usePinned) {
      const target = await assertPublicHttpUrl(currentUrl);
      try {
        page = await pinnedRequest(target, REQUEST_HEADERS, deadline);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Connection failed';
        throw new DomainError(502, `Could not fetch URL: ${reason}`);
      }
    } else {
      if (!skipDnsCheck) {
        await assertPublicHttpUrl(currentUrl);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('Request timed out')), remainingMs);
      let res: Response;
      try {
        res = await fetchFn(currentUrl, {
          headers: REQUEST_HEADERS,
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const reason = err instanceof Error ? err.message : 'Connection failed';
        throw new DomainError(502, `Could not fetch URL: ${reason}`);
      }

      page = {
        status: res.status,
        url: res.url || currentUrl,
        contentType: res.headers.get('content-type') ?? '',
        location: res.headers.get('location'),
        readHtml: async () => {
          try {
            const reader = res.body?.getReader();
            if (!reader) return (await res.text()).slice(0, MAX_HTML_BYTES);
            const decoder = new TextDecoder();
            let html = '';
            let totalBytes = 0;
            while (true) {
              if (Date.now() >= deadline) {
                await reader.cancel().catch(() => {});
                throw new Error('Request timed out');
              }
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
            return html;
          } finally {
            clearTimeout(timer);
          }
        },
      };

      if (page.status >= 300 && page.status < 400 && page.location) {
        clearTimeout(timer);
      }
    }

    if (page.status >= 300 && page.status < 400 && page.location) {
      if (hop === MAX_REDIRECT_HOPS) {
        throw new DomainError(502, 'Too many redirects');
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(page.location, currentUrl);
      } catch {
        throw new DomainError(502, 'Invalid redirect location');
      }
      if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
        throw new DomainError(400, 'Redirect to non-HTTP(S) URL is not allowed');
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return page;
  }

  throw new DomainError(502, 'Too many redirects');
}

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
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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

  // 3) Direct Open Graph / meta tag fetch with manual redirect validation & DNS IP pinning
  const page = await fetchHtmlWithSafeRedirects(targetUrl, fetchFn, skipDnsCheck);

  if (page.status < 200 || page.status >= 300) {
    if (page.status === 401 || page.status === 403 || page.status === 429) {
      throw new DomainError(
        502,
        `Target site blocked automated preview fetch (HTTP ${page.status}). You can add the link manually instead.`,
      );
    }
    throw new DomainError(502, `Target site responded with HTTP ${page.status}`);
  }

  if (
    !page.contentType.includes('text/html') &&
    !page.contentType.includes('application/xhtml+xml')
  ) {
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

  let html: string;
  try {
    html = await page.readHtml();
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Connection failed';
    throw new DomainError(502, `Could not fetch URL: ${reason}`);
  }
  return parseOpenGraphHtml(page.url || targetUrl, html);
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
