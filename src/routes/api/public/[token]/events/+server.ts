import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { EVENT_STREAM_HEADERS, openPublicEventStream } from '#lib/server/events.js';
import { handleError } from '#lib/server/http.js';

/** Tells open pages with a public link that something has changed, but not what. */
export const GET: RequestHandler = ({ params, request, url, getClientAddress }) => {
  try {
    const stream = openPublicEventStream(getDb(), params.token, {
      address: getClientAddress(),
      client: url.searchParams.get('client'),
      since: request.headers.get('last-event-id') ?? url.searchParams.get('since'),
    });
    return new Response(stream, { headers: EVENT_STREAM_HEADERS });
  } catch (err) {
    return handleError(err);
  }
};
