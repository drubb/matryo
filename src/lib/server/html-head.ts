// Reads the few things a link preview needs from an HTML head: meta tags, the title, and icons.
// The scanner only ever moves forward, so malformed markup costs no more than its length.

/** Named references for U+00A0 to U+00FF, in code point order. */
const LATIN1_ENTITIES =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn ' +
  'sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave ' +
  'Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN ' +
  'szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute ' +
  'icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml ' +
  'yacute thorn yuml';

const NAMED_ENTITIES = new Map<string, string>([
  ...LATIN1_ENTITIES.split(' ').map((name, i): [string, string] => [
    name,
    String.fromCodePoint(0xa0 + i),
  ]),
  ...Object.entries({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    ndash: '\u2013',
    mdash: '\u2014',
    lsquo: '\u2018',
    rsquo: '\u2019',
    sbquo: '\u201a',
    ldquo: '\u201c',
    rdquo: '\u201d',
    bdquo: '\u201e',
    lsaquo: '\u2039',
    rsaquo: '\u203a',
    hellip: '\u2026',
    bull: '\u2022',
    dagger: '\u2020',
    permil: '\u2030',
    euro: '\u20ac',
    trade: '\u2122',
    OElig: '\u0152',
    oelig: '\u0153',
    Scaron: '\u0160',
    scaron: '\u0161',
    Yuml: '\u0178',
    larr: '\u2190',
    rarr: '\u2192',
    minus: '\u2212',
    ensp: ' ',
    emsp: ' ',
    thinsp: ' ',
    zwnj: '',
    zwj: '\u200d',
  }),
]);

const windows1252 = new TextDecoder('windows-1252');

function fromCodePoint(code: number): string {
  // Browsers read 128 to 159 as Windows-1252, which old pages rely on for quotes and dashes.
  if (code >= 0x80 && code <= 0x9f) return windows1252.decode(Uint8Array.of(code));
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '';
  return String.fromCodePoint(code);
}

/** Decodes each reference once, so `&amp;lt;` becomes `&lt;` and not `<`. */
export function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:#x([0-9a-f]{1,32})|#(\d{1,32})|([a-z][a-z0-9]{1,15}));/gi,
    (match, hex?: string, dec?: string, name?: string) => {
      if (hex) return fromCodePoint(parseInt(hex, 16));
      if (dec) return fromCodePoint(parseInt(dec, 10));
      return NAMED_ENTITIES.get(name!) ?? NAMED_ENTITIES.get(name!.toLowerCase()) ?? match;
    },
  );
}

function matchAt(re: RegExp, text: string, index: number): string {
  re.lastIndex = index;
  return re.exec(text)?.[0] ?? '';
}

const ATTR_GAP = /[\s/]*/y;
const ATTR_NAME = /=?[^\s/>=]*/y;
const ATTR_EQUALS = /\s*=\s*/y;
const ATTR_UNQUOTED = /[^\s>]*/y;

/** Reads attributes from just after a tag name up to and including the closing `>`. */
function readAttributes(html: string, start: number): { attrs: Map<string, string>; end: number } {
  const attrs = new Map<string, string>();
  let pos = start;
  while (pos < html.length) {
    pos += matchAt(ATTR_GAP, html, pos).length;
    if (html[pos] === '>') return { attrs, end: pos + 1 };
    const name = matchAt(ATTR_NAME, html, pos);
    pos += name.length;
    const equals = matchAt(ATTR_EQUALS, html, pos);
    pos += equals.length;
    let value = '';
    if (equals) {
      const quote = html[pos];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, pos + 1);
        const stop = close === -1 ? html.length : close;
        value = html.slice(pos + 1, stop);
        pos = stop + 1;
      } else {
        value = matchAt(ATTR_UNQUOTED, html, pos);
        pos += value.length;
      }
    }
    const key = name.toLowerCase();
    if (key && !attrs.has(key)) attrs.set(key, value);
  }
  return { attrs, end: html.length };
}

function* readTags(html: string, name: 'meta' | 'link' | 'base'): Generator<Map<string, string>> {
  const open = new RegExp(`<${name}(?=[\\s/])`, 'gi');
  while (open.exec(html)) {
    const { attrs, end } = readAttributes(html, open.lastIndex);
    open.lastIndex = end;
    yield attrs;
  }
}

function readTitle(html: string): string {
  const open = /<title(?=[\s/>])/gi;
  if (!open.exec(html)) return '';
  const { end } = readAttributes(html, open.lastIndex);
  const close = /<\/title/gi;
  close.lastIndex = end;
  const match = close.exec(html);
  return match ? html.slice(end, match.index) : '';
}

export function parseHead(html: string): { meta: Map<string, string>; title: string } {
  const meta = new Map<string, string>();
  for (const attrs of readTags(html, 'meta')) {
    const key = (attrs.get('property') ?? attrs.get('name') ?? '').trim().toLowerCase();
    const content = attrs.get('content');
    if (key && content !== undefined && !meta.has(key)) {
      meta.set(key, decodeHtmlEntities(content.trim()));
    }
  }
  return { meta, title: decodeHtmlEntities(readTitle(html).replace(/\s+/g, ' ').trim()) };
}

/** Lower is better. Cards show icons at 32 pixels, so slightly larger ones are ideal. */
function iconRank(rel: string[], sizes: string, isSvg: boolean): number {
  if (!rel.includes('icon')) return 10_000; // Home screen icons only as a last resort
  if (isSvg) return 2500; // After bitmaps that are large enough, before tiny ones
  const size = Math.max(0, ...sizes.split(/\s+/).map((s) => parseInt(s, 10) || 0));
  if (size === 0) return 2000;
  return size >= 32 ? Math.min(size, 1999) : 3000 - size;
}

/**
 * Lists the addresses of the icons a page declares, best first.
 */
export function parseIconLinks(html: string, pageUrl: string): string[] {
  const resolve = (href: string | undefined, base: string): URL | null => {
    const value = decodeHtmlEntities(href?.trim() ?? '');
    return value && URL.canParse(value, base) ? new URL(value, base) : null;
  };
  let base = pageUrl;
  for (const attrs of readTags(html, 'base')) {
    if (!attrs.has('href')) continue;
    base = resolve(attrs.get('href'), pageUrl)?.href ?? pageUrl;
    break;
  }

  const icons = new Map<string, number>();
  for (const attrs of readTags(html, 'link')) {
    const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/);
    if (!rel.some((r) => r === 'icon' || r.startsWith('apple-touch-icon'))) continue;
    const url = resolve(attrs.get('href'), base);
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) continue;
    const isSvg = /svg/i.test(attrs.get('type') ?? '') || /\.svg$/i.test(url.pathname);
    url.hash = '';
    if (!icons.has(url.href)) icons.set(url.href, iconRank(rel, attrs.get('sizes') ?? '', isSvg));
  }
  return [...icons].sort((a, b) => a[1] - b[1]).map(([href]) => href);
}

function decoderFor(label: string | undefined): TextDecoder | null {
  if (!label) return null;
  try {
    return new TextDecoder(label.trim());
  } catch {
    return null; // Unknown charset name
  }
}

function charsetFromMeta(bytes: Uint8Array): string | undefined {
  const start = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
  for (const attrs of readTags(start, 'meta')) {
    const charset =
      attrs.get('charset') ??
      (attrs.get('http-equiv')?.toLowerCase() === 'content-type'
        ? charsetFromContentType(attrs.get('content') ?? '')
        : undefined);
    // A page that can be read as ASCII up to here cannot really be UTF-16.
    if (charset) return /^utf-?16/i.test(charset.trim()) ? 'utf-8' : charset;
  }
  return undefined;
}

function charsetFromContentType(contentType: string): string | undefined {
  return /charset\s*=\s*["']?([\w:.-]+)/i.exec(contentType)?.[1];
}

/** Decodes a page using its byte order mark, HTTP header, meta tag, or a UTF-8 check, in order. */
export function decodeHtml(bytes: Uint8Array, contentType: string): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder().decode(bytes);
  }
  const declared =
    decoderFor(charsetFromContentType(contentType)) ?? decoderFor(charsetFromMeta(bytes));
  if (declared) return declared.decode(bytes);
  try {
    // Streaming mode tolerates a character that was cut off at the size limit.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
  } catch {
    return windows1252.decode(bytes);
  }
}
