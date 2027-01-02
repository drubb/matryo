import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.js';
import { getTrelloApiKey } from '#lib/server/trello.js';

/** Everybody gets the key, since the link to Trello needs it. It is not a secret. */
export const load: PageServerLoad = () => ({ trelloApiKey: getTrelloApiKey(getDb()) });
