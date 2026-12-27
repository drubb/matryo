import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { addAttachment, listAttachments, maxAttachmentBytes } from '#lib/server/attachments.js';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { handleError, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ params, locals }) => {
  try {
    const attachments = listAttachments(getDb(), requireUser(locals), params.id);
    return json({ attachments, maxBytes: maxAttachmentBytes() });
  } catch (err) {
    return handleError(err);
  }
};

function readName(header: string | null): string {
  try {
    return decodeURIComponent(header ?? '');
  } catch {
    throw new DomainError(400, 'The name of the file has to be URL-encoded');
  }
}

/** Takes the file itself as the body, since forms would have to fit into memory. */
export const POST: RequestHandler = async ({ params, request, locals }) => {
  try {
    const file = {
      // In a header, because addresses end up in the logs of reverse proxies
      name: readName(request.headers.get('x-file-name')),
      body: request.body,
      declaredSize: Number(request.headers.get('content-length')) || 0,
    };
    return json(await addAttachment(getDb(), requireUser(locals), params.id, file), {
      status: 201,
    });
  } catch (err) {
    return handleError(err);
  }
};
