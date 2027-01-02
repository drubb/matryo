import type { ApiTokenScope } from '#lib/types.js';

const ALL: ApiTokenScope[] = ['extension', 'read', 'write'];
const READ: ApiTokenScope[] = ['read', 'write'];
const SAVE: ApiTokenScope[] = ['extension', 'write'];
const WRITE: ApiTokenScope[] = ['write'];

/**
 * What API tokens can be used for. Everything that is missing here needs a browser session, such as
 * accounts, tokens, imports, sharing, and emptying the trash. Tokens with the scope `calendar` are
 * only accepted as part of the address of a feed, see `/api/calendar/[token].ics`.
 */
const SCOPES: Record<string, ApiTokenScope[]> = {
  'GET /api/boards/tree': ALL,
  'GET /api/boards/[id]': ALL,
  'GET /api/entries/find-link': ALL,

  'GET /api/boards/[id]/activity': READ,
  'GET /api/boards/[id]/archive': READ,
  'GET /api/boards/[id]/members': READ,
  'GET /api/columns/[id]/stats': READ,
  'GET /api/entries/[id]': READ,
  'GET /api/entries/[id]/comments': READ,
  'GET /api/entries/[id]/attachments': READ,
  'GET /api/attachments/[id]': READ,
  'GET /api/entries/[id]/stats': READ,
  'GET /api/entries/[id]/votes': READ,
  'GET /api/export': READ,
  'GET /api/labels': READ,
  'GET /api/search': READ,
  'GET /api/search/labels': READ,
  'GET /api/templates': READ,
  'GET /api/templates/[id]': READ,
  'GET /api/trash': READ,
  'GET /api/uploads/[filename]': READ,

  // Tools that change something are only offered to tokens that can write
  'POST /api/mcp': READ,
  'GET /api/mcp': READ,
  'DELETE /api/mcp': READ,

  'POST /api/columns/[columnId]/entries': SAVE,
  'PATCH /api/entries/[id]': SAVE,

  'POST /api/boards/[boardId]/columns': WRITE,
  'PUT /api/boards/[id]/voting': WRITE,
  'PATCH /api/columns/[id]': WRITE,
  'DELETE /api/columns/[id]': WRITE,
  'DELETE /api/entries/[id]': WRITE,
  'POST /api/entries/bulk': WRITE,
  'POST /api/entries/[id]/convert': WRITE,
  'POST /api/entries/[id]/duplicate': WRITE,
  'POST /api/entries/[id]/comments': WRITE,
  'PATCH /api/entries/[id]/comments/[commentId]': WRITE,
  'DELETE /api/entries/[id]/comments/[commentId]': WRITE,
  'POST /api/entries/[id]/attachments': WRITE,
  'DELETE /api/attachments/[id]': WRITE,
  'POST /api/attachments/[id]/restore': WRITE,
  'PUT /api/entries/[id]/votes': WRITE,
  'DELETE /api/entries/[id]/votes': WRITE,
  'POST /api/labels': WRITE,
  'PATCH /api/labels/[id]': WRITE,
  'DELETE /api/labels/[id]': WRITE,
  'POST /api/links/preview': WRITE,
  'POST /api/templates': WRITE,
  'PATCH /api/templates/[id]': WRITE,
  'DELETE /api/templates/[id]': WRITE,
  'POST /api/trash/[id]/restore': WRITE,
  'POST /api/trash/restore': WRITE,
  'POST /api/uploads': WRITE,
};

export function scopeAllows(scope: ApiTokenScope, method: string, routeId: string | null): boolean {
  return SCOPES[`${method} ${routeId}`]?.includes(scope) ?? false;
}
