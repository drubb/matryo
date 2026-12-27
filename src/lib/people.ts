import type { Person } from './types.js';

/** The name to show for an account. */
export function personName(person: Pick<Person, 'username' | 'displayName'>): string {
  return person.displayName || person.username;
}

/** Two letters that stand for a person where there is no space for the name. */
export function personInitials(person: Pick<Person, 'username' | 'displayName'>): string {
  const words = personName(person)
    .split(/[\s._-]+/)
    .map((word) => [...word].filter((char) => /[\p{L}\p{N}]/u.test(char)))
    .filter((letters) => letters.length > 0);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? words[0].slice(0, 2) : [words[0][0], words.at(-1)![0]];
  return letters.join('').toUpperCase();
}
