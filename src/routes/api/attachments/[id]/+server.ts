import { m } from '#lib/paraglide/messages.js';
import fs from 'node:fs/promises';
import { Readable } from 'node:stream';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { openAttachment, setAttachmentRemoved } from '#lib/server/attachments.js';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { handleError, requireUser } from '#lib/server/http.js';

/** Always as a download, since a file such as HTML or SVG could run scripts in Matryo. */
export const GET: RequestHandler = async ({ params, locals }) => {
  try {
    const attachment = openAttachment(getDb(), requireUser(locals), params.id);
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
  } catch (err) {
    return handleError(err);
  }
};

export const DELETE: RequestHandler = ({ params, locals }) => {
  try {
    setAttachmentRemoved(getDb(), requireUser(locals), params.id, true);
    return json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
};
