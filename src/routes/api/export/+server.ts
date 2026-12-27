import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.js';
import { streamWorkspaceExport, streamZipExport } from '#lib/server/export.js';
import { handleError, requireUser } from '#lib/server/http.js';

/** Sends everything as JSON, or with `?format=zip` as a ZIP file that includes attached files. */
export const GET: RequestHandler = ({ locals, url }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    const isZip = url.searchParams.get('format') === 'zip';
    const chunks: AsyncGenerator<string | Uint8Array> = isZip
      ? streamZipExport(db, user)
      : streamWorkspaceExport(db, user);
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(typeof value === 'string' ? encoder.encode(value) : value);
      },
      async cancel() {
        await chunks.return(undefined);
      },
    });
    const filename = `matryo-export-${new Date().toISOString().slice(0, 10)}`;
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': isZip ? 'application/zip' : 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}.${isZip ? 'zip' : 'json'}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleError(err);
  }
};
