import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createTemplateSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { createTemplateFromBoard, listTemplates } from '#lib/server/templates.js';
import { handleError, parseBody, requireUser } from '#lib/server/http.js';

export const GET: RequestHandler = ({ locals }) => {
  try {
    const user = requireUser(locals);
    const db = getDb();
    return json({ templates: listTemplates(db, user) });
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = async ({ request, locals }) => {
  try {
    const user = requireUser(locals);
    const body = await parseBody(request, createTemplateSchema);
    const db = getDb();
    const template = createTemplateFromBoard(db, user, body.boardId, {
      name: body.name,
      description: body.description,
      includeEntries: body.includeEntries,
      isShared: body.isShared,
    });
    return json(template, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
