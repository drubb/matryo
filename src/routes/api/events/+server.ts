import { m } from '#lib/paraglide/messages.js';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { EVENT_STREAM_HEADERS, openEventStream } from '#lib/server/events.js';
import { handleError, requireUser } from '#lib/server/http.js';

/** Live updates for open pages, as server-sent events. */
export const GET: RequestHandler = ({ locals, request, url }) => {
  try {
    const user = requireUser(locals);
    if (!locals.sessionTokenHash) throw new DomainError(403, m.sign_in_to_get_live_updates());
    const stream = openEventStream(getDb(), user, {
      sessionHash: locals.sessionTokenHash,
      client: url.searchParams.get('client'),
      since: request.headers.get('last-event-id') ?? url.searchParams.get('since'),
    });
    return new Response(stream, { headers: EVENT_STREAM_HEADERS });
  } catch (err) {
    return handleError(err);
  }
};
