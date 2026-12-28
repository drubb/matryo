import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';
import { restoreAllFromTrash } from '#lib/server/trash.js';
import { restoreReferencedUploadsFromTrash } from '#lib/server/uploads.js';
import { bulkRestoreSchema } from '#lib/server/schemas.js';

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireUser(locals);
    const { ids } = await parseBody(request, bulkRestoreSchema);
    const db = getDb();
    const restored = restoreAllFromTrash(db, user, ids);
    await restoreReferencedUploadsFromTrash(db).catch(() => 0);
    return json({ ok: true, restored });
  } catch (err) {
    return handleError(err);
  }
};
