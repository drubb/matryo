import { m } from '#lib/paraglide/messages.js';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { LinkPreview } from '#lib/types.js';
import {
  cleanMetaText,
  deriveEmbedUrl,
  extractVimeoId,
  extractYouTubeEmbedUrl,
  pickFirstImageUrl,
  safeHttpUrl,
} from '#lib/url.js';
import { DomainError } from './errors.js';
import { decodeHtml, parseHead } from './html-head.js';

export { extractYouTubeEmbedUrl };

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
  const fill =
    sides.length === 2 ? Array.from({ length: 8 - left.length - right.length }, () => '0') : [];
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

/** Thrown for addresses in private networks, which the server must not contact. */
export class PrivateAddressError extends DomainError {
  readonly origin: string;

  constructor(url: URL, message = m.local_private_urls_cannot_be_fetched()) {
    super(400, message);
    this.origin = url.origin;
  }
}

interface ResolvedTarget {
  url: URL;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
}

export async function assertPublicHttpUrl(rawUrl: string): Promise<ResolvedTarget> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new DomainError(400, m.invalid_url());
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new DomainError(400, m.only_http_and_https_urls_are_supported());
  }
  const hostname = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new PrivateAddressError(u);
  }

  const literalVersion = net.isIP(hostname);
  if (literalVersion === 4 || literalVersion === 6) {
    if (isPrivateIp(hostname)) {
      throw new PrivateAddressError(u);
    }
    return { url: u, pinnedAddress: hostname, pinnedFamily: literalVersion };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      throw new PrivateAddressError(u, m.url_resolves_to_a_private_or_unreachable());
    }
    const first = records[0];
    return {
      url: u,
      pinnedAddress: first.address,
      pinnedFamily: first.family === 6 ? 6 : 4,
    };
  } catch (err) {
    if (err instanceof DomainError) throw err;
    throw new DomainError(502, m.could_not_resolve_hostname_hostname({ hostname }));
  }
}

export function parseOpenGraphHtml(targetUrl: string, html: string): LinkPreview {
  const { meta, title: rawTitleTag } = parseHead(html);
  let fallbackHost: string | null = null;
  try {
    fallbackHost = new URL(targetUrl).hostname.replace(/^www\./, '');
  } catch {
    fallbackHost = null;
  }

  const title = cleanMetaText(
    meta.get('og:title') || meta.get('twitter:title') || rawTitleTag || fallbackHost || targetUrl,
  ).slice(0, 200);

  const description = cleanMetaText(
    meta.get('og:description') || meta.get('twitter:description') || meta.get('description') || '',
  ).slice(0, 10000);

  const siteName =
    cleanMetaText(meta.get('og:site_name') || fallbackHost || '').slice(0, 120) || null;
  const rawImage =
    meta.get('og:image:secure_url') || meta.get('og:image') || meta.get('twitter:image') || null;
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
const HTML_REQUEST_HEADERS = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
  'User-Agent': 'MatryoLinkPreview/1.0',
};

const IMAGE_REQUEST_HEADERS = {
  Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9,image/*;q=0.5',
  'User-Agent': 'MatryoLinkPreview/1.0',
};

interface ReadOptions {
  maxBytes: number;
  /** Stop reading once the closing head tag has arrived. */
  stopAfterHead?: boolean;
}

/** Collects response chunks and decides when enough has been read. */
class BodyCollector {
  private chunks: Uint8Array[] = [];
  private tail = '';
  private total = 0;
  private readonly options: ReadOptions;

  constructor(options: ReadOptions) {
    this.options = options;
  }

  /** Returns true when no further data is needed. */
  add(chunk: Uint8Array): boolean {
    this.chunks.push(chunk);
    this.total += chunk.byteLength;
    if (this.total >= this.options.maxBytes) return true;
    if (!this.options.stopAfterHead) return false;
    const text = this.tail + Buffer.from(chunk).toString('latin1').toLowerCase();
    this.tail = text.slice(-6);
    return text.includes('</head>');
  }

  toBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

interface FetchedPage {
  status: number;
  url: string;
  contentType: string;
  location: string | null;
  readBody: (options: ReadOptions) => Promise<Buffer>;
}

function pinnedRequest(
  target: ResolvedTarget,
  headers: Record<string, string>,
  deadline: number,
  /** Sent with POST. Without one, this is a GET request. */
  body?: Buffer,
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
        method: body ? 'POST' : 'GET',
        headers: {
          ...headers,
          ...(body ? { 'Content-Length': String(body.length) } : {}),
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

        let bodyPromise: Promise<Buffer> | null = null;
        let rejectActiveRead: ((err: Error) => void) | null = null;
        const readBody = (options: ReadOptions): Promise<Buffer> => {
          if (bodyPromise) return bodyPromise;
          bodyPromise = new Promise<Buffer>((resolveBody, rejectBody) => {
            const collector = new BodyCollector(options);
            let finished = false;

            const finish = () => {
              if (finished) return;
              finished = true;
              clearDeadlineTimer();
              rejectActiveRead = null;
              resolveBody(collector.toBuffer());
            };

            const fail = (err: Error) => {
              if (finished) return;
              finished = true;
              clearDeadlineTimer();
              rejectActiveRead = null;
              rejectBody(err);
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
              if (collector.add(chunk)) {
                res.destroy();
                finish();
              }
            });
            res.on('end', finish);
            res.on('close', finish);
            res.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
          });
          return bodyPromise;
        };

        // Clear the pre-response timeout timer and re-arm for body reading
        clearDeadlineTimer();
        deadlineTimer = setTimeout(
          () => {
            const timeoutErr = new Error('Request timed out');
            res.destroy(timeoutErr);
            req.destroy(timeoutErr);
            rejectActiveRead?.(timeoutErr);
          },
          Math.max(1, deadline - Date.now()),
        );
        settled = true;
        resolve({
          status,
          url: target.url.toString(),
          contentType,
          location,
          readBody,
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
    req.end(body);
  });
}

/** Sends data to an address on the internet, but never to one in a private network. */
export async function postToPublicUrl(
  url: string,
  headers: Record<string, string>,
  body: Buffer,
): Promise<{ status: number }> {
  const target = await assertPublicHttpUrl(url);
  const res = await pinnedRequest(target, headers, Date.now() + REQUEST_TIMEOUT_MS, body);
  if (!res.location) await res.readBody({ maxBytes: 4096 });
  return { status: res.status };
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  headers: Record<string, string>,
  fetchFn: typeof fetch,
  skipDnsCheck: boolean,
): Promise<FetchedPage> {
  let currentUrl = initialUrl;
  const usePinned = fetchFn === fetch && !skipDnsCheck;
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new DomainError(502, m.could_not_fetch_url_request_timed_out());
    }

    let page: FetchedPage;

    if (usePinned) {
      const target = await assertPublicHttpUrl(currentUrl);
      try {
        page = await pinnedRequest(target, headers, deadline);
      } catch (err) {
        const reason = err instanceof Error ? err.message : m.connection_failed();
        throw new DomainError(502, m.could_not_fetch_url_reason({ reason }));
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
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const reason = err instanceof Error ? err.message : m.connection_failed();
        throw new DomainError(502, m.could_not_fetch_url_reason({ reason }));
      }

      page = {
        status: res.status,
        url: res.url || currentUrl,
        contentType: res.headers.get('content-type') ?? '',
        location: res.headers.get('location'),
        readBody: async (options) => {
          try {
            const collector = new BodyCollector(options);
            const reader = res.body?.getReader();
            if (!reader) return collector.toBuffer();
            while (true) {
              if (Date.now() >= deadline) {
                await reader.cancel().catch(() => {});
                throw new Error('Request timed out');
              }
              const { done, value } = await reader.read();
              if (done) break;
              if (collector.add(value)) {
                await reader.cancel().catch(() => {});
                break;
              }
            }
            return collector.toBuffer();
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
        throw new DomainError(502, m.too_many_redirects());
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(page.location, currentUrl);
      } catch {
        throw new DomainError(502, m.invalid_redirect_location());
      }
      if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
        throw new DomainError(400, m.redirect_to_non_http_s_url_is());
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return page;
  }

  throw new DomainError(502, m.too_many_redirects());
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
              : m.youtube_video(),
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
              : m.vimeo_video(),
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
  const page = await fetchWithSafeRedirects(targetUrl, HTML_REQUEST_HEADERS, fetchFn, skipDnsCheck);

  if (page.status < 200 || page.status >= 300) {
    if (page.status === 401 || page.status === 403 || page.status === 429) {
      throw new DomainError(
        502,
        m.target_site_blocked_automated_preview_fetch_http({ status: page.status }),
      );
    }
    throw new DomainError(502, m.target_site_responded_with_http_status({ status: page.status }));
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
    const body = await page.readBody({ maxBytes: MAX_HTML_BYTES, stopAfterHead: true });
    html = decodeHtml(body, page.contentType);
  } catch (err) {
    const reason = err instanceof Error ? err.message : m.connection_failed();
    throw new DomainError(502, m.could_not_fetch_url_reason({ reason }));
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

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

/** Downloads an image with the same private-address and redirect checks as link previews. */
export async function fetchRemoteImage(
  imageUrl: string,
  fetchFn: typeof fetch = fetch,
  skipDnsCheck = false,
): Promise<Buffer> {
  const page = await fetchWithSafeRedirects(imageUrl, IMAGE_REQUEST_HEADERS, fetchFn, skipDnsCheck);
  if (page.status < 200 || page.status >= 300) {
    throw new DomainError(502, m.image_server_responded_with_http_status({ status: page.status }));
  }
  const body = await page.readBody({ maxBytes: MAX_IMAGE_BYTES + 1 });
  if (body.byteLength > MAX_IMAGE_BYTES) {
    throw new DomainError(502, m.image_is_larger_than_5_mb());
  }
  return body;
}

/** Downloads the head of a web page. `url` is the address after redirects. */
export async function fetchPageHead(pageUrl: string): Promise<{ url: string; html: string }> {
  const page = await fetchWithSafeRedirects(pageUrl, HTML_REQUEST_HEADERS, fetch, false);
  if (page.status < 200 || page.status >= 300) {
    throw new DomainError(502, m.target_site_responded_with_http_status({ status: page.status }));
  }
  const body = await page.readBody({ maxBytes: MAX_HTML_BYTES, stopAfterHead: true });
  return { url: page.url || pageUrl, html: decodeHtml(body, page.contentType) };
}
