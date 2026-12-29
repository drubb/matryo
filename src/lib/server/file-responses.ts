import { m } from '#lib/paraglide/messages.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { DomainError } from './errors.js';
import { sniffImageExtension } from './image-type.js';
import { getSiteIcon } from './site-icons.js';
import { getThumbnail } from './thumbnails.js';
import { getUploadsDir } from './uploads.js';

/** Answers with files. Callers check access. */

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

export const notFound = (): Response => new Response('Not found', { status: 404 });

/** With `?thumbnail`, sends a small version of the image, if there is a reason to have one. */
export async function sendUpload(
  filename: string,
  { searchParams }: URL,
  cacheControl: string,
): Promise<Response> {
  const small = searchParams.has('thumbnail') ? await getThumbnail(filename) : null;
  const data = small ?? (await fs.readFile(path.join(getUploadsDir(), filename)).catch(() => null));
  if (!data) return notFound();
  // Images that were converted later still have their old name
  const ext = sniffImageExtension(data) ?? path.extname(filename).slice(1).toLowerCase();
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
      'Cache-Control': cacheControl,
      'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** Always as a download, since a file such as HTML or SVG could run scripts in Matryo. */
export async function sendAttachment(attachment: {
  name: string;
  path: string;
}): Promise<Response> {
  const file = await fs.open(attachment.path).catch(() => {
    throw new DomainError(404, m.this_file_is_missing_on_the_server());
  });
  const { size } = await file.stat();
  const fallback = attachment.name.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(attachment.name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return new Response(Readable.toWeb(file.createReadStream()) as ReadableStream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
      'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// Browsers allow few parallel requests per server, so a slow site must not hold one for long.
// The download continues in the background and the icon shows up on the next visit.
const MAX_WAIT_MS = 3000;

function noIcon(cacheControl: string): Response {
  return new Response('Not found', { status: 404, headers: { 'Cache-Control': cacheControl } });
}

export async function sendSiteIcon(
  origin: string,
  /** Whether the browser may ask sites in a private network itself. */
  { allowRedirect }: { allowRedirect: boolean },
): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), MAX_WAIT_MS);
  });
  const icon = await Promise.race([getSiteIcon(origin), timeout]);
  clearTimeout(timer);

  if (!icon) return noIcon('no-store');
  if (icon.kind === 'none' || (icon.kind === 'private' && !allowRedirect)) {
    return noIcon('private, max-age=3600');
  }
  if (icon.kind === 'private') {
    return new Response(null, {
      status: 307,
      headers: {
        Location: `${origin}/favicon.ico`,
        'Cache-Control': 'private, max-age=3600',
        'Referrer-Policy': 'no-referrer',
      },
    });
  }
  return new Response(icon.bytes as BodyInit, {
    headers: {
      'Content-Type': icon.contentType,
      'Cache-Control': 'private, max-age=604800',
      // SVG can contain scripts. The sandbox keeps them from running if the icon is opened directly.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
