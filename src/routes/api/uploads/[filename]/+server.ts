import fs from 'node:fs/promises';
import path from 'node:path';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { canReadUpload } from '#lib/server/upload-access.js';
import { getUploadsDir, UPLOAD_FILENAME_RE } from '#lib/server/uploads.js';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

export const GET: RequestHandler = async ({ params, locals }) => {
  const filename = params.filename;
  if (
    !UPLOAD_FILENAME_RE.test(filename) ||
    !locals.user ||
    !canReadUpload(getDb(), locals.user, filename)
  ) {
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
