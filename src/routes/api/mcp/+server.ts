import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { handleError, readTextWithLimit, requireUser } from '#lib/server/http.js';
import { handleMcpMessage } from '#lib/server/mcp.js';

export const POST: RequestHandler = async ({ request, url, locals }) => {
  try {
    const actor = requireUser(locals);
    if (!locals.tokenScope) {
      throw new DomainError(403, 'Use an API token to connect an assistant');
    }
    const context = { db: getDb(), actor, origin: url.origin };
    const canWrite = locals.tokenScope === 'write';
    return await handleMcpMessage(
      context,
      canWrite,
      request.headers,
      await readTextWithLimit(request),
    );
  } catch (err) {
    return handleError(err);
  }
};

/** Older clients try these for messages from the server and for the end of a session. */
const notSupported: RequestHandler = () =>
  new Response(null, { status: 405, headers: { Allow: 'POST' } });
export const GET = notSupported;
export const DELETE = notSupported;
