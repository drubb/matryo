import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createTemplateSchema } from '#lib/server/schemas.js';
import { getDb } from '#lib/server/db.js';
import { createTemplate, createTemplateFromBoard, listTemplates } from '#lib/server/templates.js';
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
    const { boardId, columns = [] } = body;
    const template =
      boardId === undefined
        ? createTemplate(db, user, { ...body, columns })
        : createTemplateFromBoard(db, user, boardId, body);
    return json(template, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
