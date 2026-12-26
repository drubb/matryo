import { json } from '@sveltejs/kit';
import type { ZodType } from 'zod';
import { DomainError } from './errors.js';

const DEFAULT_MAX_JSON_BYTES = 1024 * 1024; // 1 MB

export function isPayloadTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; message?: unknown };
  if (e.status === 413) return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return /BODY_SIZE_LIMIT|Payload Too Large|Content-length.*exceeds/i.test(msg);
}

async function readJsonWithLimit(request: Request, maxBytes: number): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) {
    throw new DomainError(400, 'Invalid JSON body');
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new DomainError(413, 'Request body exceeds the 1 MB limit');
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    if (isPayloadTooLargeError(err)) {
      throw new DomainError(413, 'Request body exceeds the server body size limit');
    }
    throw new DomainError(400, 'Invalid JSON body');
  }

  const text = Buffer.concat(chunks, totalBytes).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new DomainError(400, 'Invalid JSON body');
  }
}

export async function parseBody<T>(
  request: Request,
  schema: ZodType<T>,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
): Promise<T> {
  const raw = await readJsonWithLimit(request, maxBytes);
  const result = schema.safeParse(raw);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    throw new DomainError(400, firstIssue?.message || 'Validation failed');
  }
  return result.data;
}

export function handleError(err: unknown): Response {
  if (err instanceof DomainError) {
    return json({ error: err.message }, { status: err.status });
  }
  console.error('[matryo] Unexpected API error:', err);
  return json({ error: 'Internal server error' }, { status: 500 });
}
