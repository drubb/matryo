import fs from 'node:fs/promises';
import path from 'node:path';
import type { RequestHandler } from './$types';
import { getUploadsDir } from '#lib/server/uploads.js';

const FILENAME_RE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/i;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export const GET: RequestHandler = async ({ params }) => {
  const filename = params.filename;
  if (!FILENAME_RE.test(filename)) {
    return new Response('Not found', { status: 404 });
  }

  const ext = path.extname(filename).slice(1).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const fullPath = path.join(getUploadsDir(), filename);

  try {
    const data = await fs.readFile(fullPath);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'Content-Security-Policy': "default-src 'none'",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
};
