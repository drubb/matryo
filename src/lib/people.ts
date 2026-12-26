import type { Person } from './types.js';

/** The name to show for an account. */
export function personName(person: Pick<Person, 'username' | 'displayName'>): string {
  return person.displayName || person.username;
}
