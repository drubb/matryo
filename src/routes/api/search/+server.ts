import { m } from '#lib/paraglide/messages.js';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { DomainError } from '#lib/server/errors.js';
import { handleError, requireUser } from '#lib/server/http.js';
import { searchEntries } from '#lib/server/search.js';
import { searchSchema } from '#lib/server/schemas.js';

export const GET: RequestHandler = ({ url, locals }) => {
  try {
    const user = requireUser(locals);
    const labels = url.searchParams.getAll('label');
    const input = searchSchema.safeParse({ ...Object.fromEntries(url.searchParams), labels });
    if (!input.success) {
      throw new DomainError(400, input.error.issues[0]?.message ?? m.validation_failed());
    }
    const { q, limit, ...filters } = input.data;
    return json({ results: searchEntries(getDb(), user, q, filters, limit) });
  } catch (err) {
    return handleError(err);
  }
};
