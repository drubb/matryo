import { m } from '#lib/paraglide/messages.js';
import { json } from '@sveltejs/kit';
import type { ZodType } from 'zod';
import type { SessionUser } from './auth.js';
import { DomainError } from './errors.js';

const DEFAULT_MAX_JSON_BYTES = 1024 * 1024; // 1 MB

export function isPayloadTooLargeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; message?: unknown };
  if (e.status === 413) return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return /BODY_SIZE_LIMIT|Payload Too Large|Content-length.*exceeds/i.test(msg);
}

export async function readTextWithLimit(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) {
    throw new DomainError(400, m.invalid_json_body());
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
        throw new DomainError(413, m.request_body_exceeds_limit({ size: maxBytes / 1024 / 1024 }));
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof DomainError) throw err;
    if (isPayloadTooLargeError(err)) {
      throw new DomainError(413, m.request_body_exceeds_the_server_body_size());
    }
    throw new DomainError(400, m.invalid_json_body());
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

async function readJsonWithLimit(request: Request, maxBytes: number): Promise<unknown> {
  const text = await readTextWithLimit(request, maxBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new DomainError(400, m.invalid_json_body());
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
    throw new DomainError(400, firstIssue?.message || m.validation_failed());
  }
  return result.data;
}

/** Returns the signed-in user. `hooks.server.ts` already turns away everyone else. */
export function requireUser(locals: App.Locals): SessionUser {
  if (!locals.user) throw new DomainError(401, m.authentication_required());
  return locals.user;
}

/** For what an API token must never do, even if the hook would let it through. */
export function requireSession(locals: App.Locals): SessionUser {
  const user = requireUser(locals);
  if (!locals.sessionTokenHash) throw new DomainError(403, m.sign_in_with_your_password_to_do());
  return user;
}

/** Account management needs an admin who signed in with a password, not an API token. */
export function requireAdmin(locals: App.Locals): SessionUser {
  const user = requireUser(locals);
  if (user.role !== 'admin' || !locals.sessionTokenHash) {
    throw new DomainError(403, m.only_admins_can_manage_accounts());
  }
  return user;
}

/** For what concerns the data of all accounts, such as backups. */
export function requireFirstAdmin(locals: App.Locals): SessionUser {
  const user = requireAdmin(locals);
  if (!user.isFirstAdmin) throw new DomainError(403, m.only_the_first_admin_can_do_that());
  return user;
}

export function handleError(err: unknown): Response {
  if (err instanceof DomainError) {
    return json({ error: err.message }, { status: err.status });
  }
  console.error('[matryo] Unexpected API error:', err);
  return json({ error: m.internal_server_error() }, { status: 500 });
}
