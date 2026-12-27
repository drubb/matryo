import type { RequestHandler } from './$types';
import { getUserByApiToken } from '#lib/server/auth.js';
import { createCalendar } from '#lib/server/calendar.js';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { handleError } from '#lib/server/http.js';

/** Calendar apps cannot sign in or send a header, so the address contains the token. */
export const GET: RequestHandler = ({ params, url }) => {
  try {
    const db = getDb();
    const access = getUserByApiToken(db, params.token);
    // Other tokens can do more, so they must not end up in the logs and settings of other programs
    if (access?.scope !== 'calendar') throw new DomainError(404, 'Calendar not found');
    const calendar = createCalendar(db, access.user, {
      origin: url.origin,
      onlyAssigned: url.searchParams.get('shared') === 'assigned',
    });
    return new Response(calendar, {
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="matryo.ics"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    return handleError(err);
  }
};
