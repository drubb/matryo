import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError } from '#lib/server/http.js';
import { restoreFromTrash } from '#lib/server/trash.js';
import { restoreReferencedUploadsFromTrash } from '#lib/server/uploads.js';

export const POST: RequestHandler = async ({ params }) => {
  try {
    const db = getDb();
    const restored = restoreFromTrash(db, params.id);
    await restoreReferencedUploadsFromTrash(db).catch(() => 0);
    return json(restored);
  } catch (err) {
    return handleError(err);
  }
};
