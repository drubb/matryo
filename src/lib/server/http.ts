import { json } from '@sveltejs/kit';
import type { ZodType } from 'zod';
import { DomainError } from './boards.js';

export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new DomainError(400, 'Invalid JSON body');
  }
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
