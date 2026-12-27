import type { SessionUser } from '#lib/server/auth.js';
import type { ApiTokenScope } from '#lib/types.js';

declare global {
  namespace App {
    interface Locals {
      user: SessionUser | null;
      sessionTokenHash: string | null;
      /** Set if the request was made with an API token instead of a session. */
      tokenScope: ApiTokenScope | null;
    }
  }
}

export {};
