import { m } from '#lib/paraglide/messages.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { isPayloadTooLargeError, requireUser } from '#lib/server/http.js';
import { addImage } from '#lib/server/image-uploads.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const POST: RequestHandler = async ({ request, locals }) => {
  const user = requireUser(locals);
  const rawLength = request.headers.get('content-length');
  if (rawLength) {
    const contentLength = Number(rawLength);
    // Allow small multipart overhead above the 10 MB file cap
    if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
      return json({ error: m.image_must_be_between_1_byte_and() }, { status: 413 });
    }
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return json({ error: m.no_image_file_provided() }, { status: 400 });
    }

    if (!ALLOWED_TYPES.has(file.type)) {
      return json({ error: m.unsupported_image_type_use_png_jpeg_webp() }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      return json(
        { error: m.image_must_be_between_1_byte_and() },
        { status: file.size > MAX_UPLOAD_BYTES ? 413 : 400 },
      );
    }

    const filename = await addImage(getDb(), user.id, new Uint8Array(await file.arrayBuffer()));
    if (!filename) {
      return json({ error: m.this_image_cannot_be_read() }, { status: 400 });
    }
    return json({ url: `/api/uploads/${filename}` }, { status: 201 });
  } catch (err) {
    if (isPayloadTooLargeError(err)) {
      return json({ error: m.uploaded_image_exceeds_the_server_body_size() }, { status: 413 });
    }
    console.error('[matryo] Image upload failed:', err);
    return json({ error: m.failed_to_save_uploaded_image() }, { status: 500 });
  }
};
