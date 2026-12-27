import { describe, expect, it } from 'vitest';
import { personInitials } from '../src/lib/people.js';

const initials = (displayName: string, username = 'user') =>
  personInitials({ displayName, username });

describe('personInitials', () => {
  it('uses the first and the last name', () => {
    expect(initials('Ben Okafor')).toBe('BO');
    expect(initials('Maria del Carmen Ruiz')).toBe('MR');
    expect(initials('ömer çelik')).toBe('ÖÇ');
  });

  it('uses two letters of a single name or of the username', () => {
    expect(initials('Anna')).toBe('AN');
    expect(initials('', 'guest')).toBe('GU');
    expect(initials('', 'jo.miller')).toBe('JM');
    expect(initials('X')).toBe('X');
  });

  it('skips everything that is not a letter or a number', () => {
    expect(initials('Kim (Sales)')).toBe('KS');
    expect(initials('🎉 Party')).toBe('PA');
    expect(initials('***')).toBe('?');
  });
});
