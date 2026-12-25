declare global {
  namespace App {
    interface Locals {
      user: {
        id: number;
        username: string;
      } | null;
      sessionTokenHash: string | null;
    }
  }
}

export {};
