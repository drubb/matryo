import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createTemplateSchema } from '#lib/types.js';
import { getDb } from '#lib/server/db.js';
import { createTemplateFromBoard, listTemplates } from '#lib/server/templates.js';
import { handleError, parseBody } from '#lib/server/http.js';

export const GET: RequestHandler = () => {
  try {
    const db = getDb();
    return json({ templates: listTemplates(db) });
  } catch (err) {
    return handleError(err);
  }
};

export const POST: RequestHandler = async ({ request }) => {
  try {
    const body = await parseBody(request, createTemplateSchema);
    const db = getDb();
    const template = createTemplateFromBoard(db, body.boardId, {
      name: body.name,
      description: body.description,
    });
    return json(template, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
};
