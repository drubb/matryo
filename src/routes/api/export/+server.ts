import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { exportWorkspace } from '#lib/server/export.js';
import { handleError } from '#lib/server/http.js';

export const GET: RequestHandler = () => {
  try {
    const db = getDb();
    const payload = exportWorkspace(db);
    const date = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="matryo-export-${date}.json"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleError(err);
  }
};
