import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { isPayloadTooLargeError, requireUser } from '#lib/server/http.js';
import { registerUpload } from '#lib/server/upload-access.js';
import { saveUpload } from '#lib/server/uploads.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const POST: RequestHandler = async ({ request, locals }) => {
  const user = requireUser(locals);
  const rawLength = request.headers.get('content-length');
  if (rawLength) {
    const contentLength = Number(rawLength);
    // Allow small multipart overhead above the 10 MB file cap
    if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
      return json({ error: 'Image must be between 1 byte and 10 MB' }, { status: 413 });
    }
  }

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
      return json(
        { error: 'Image must be between 1 byte and 10 MB' },
        { status: file.size > MAX_UPLOAD_BYTES ? 413 : 400 },
      );
    }

    const filename = await saveUpload(new Uint8Array(await file.arrayBuffer()), ext);
    registerUpload(getDb(), filename, user.id);
    return json({ url: `/api/uploads/${filename}` }, { status: 201 });
  } catch (err) {
    if (isPayloadTooLargeError(err)) {
      return json(
        { error: 'Uploaded image exceeds the server body size limit (max 10 MB).' },
        { status: 413 },
      );
    }
    console.error('[matryo] Image upload failed:', err);
    return json({ error: 'Failed to save uploaded image' }, { status: 500 });
  }
};
