import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getUploadsDir } from '#lib/server/uploads.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const POST: RequestHandler = async ({ request }) => {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return json({ error: 'No image file provided' }, { status: 400 });
    }

    const ext = ALLOWED_TYPES[file.type];
    if (!ext) {
      return json(
        { error: 'Unsupported image type. Use PNG, JPEG, WebP, or GIF.' },
        { status: 400 },
      );
    }

    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return json({ error: 'Image must be between 1 byte and 10 MB' }, { status: 400 });
    }

    const dir = getUploadsDir();
    await fs.mkdir(dir, { recursive: true });

    const filename = `${crypto.randomUUID()}.${ext}`;
    const fullPath = path.join(dir, filename);
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(fullPath, buffer);

    return json({ url: `/api/uploads/${filename}` }, { status: 201 });
  } catch (err) {
    console.error('[matryo] Image upload failed:', err);
    return json({ error: 'Failed to save uploaded image' }, { status: 500 });
  }
};
