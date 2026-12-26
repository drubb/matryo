import type { SessionUser } from '#lib/server/auth.js';

declare global {
  namespace App {
    interface Locals {
      user: SessionUser | null;
      sessionTokenHash: string | null;
    }
  }
}

export {};
