import { m } from '#lib/paraglide/messages.js';
import type { LanguagePreference } from './types.js';

/** Languages are listed by their own names. */
export const LANGUAGE_OPTIONS: Array<{ value: LanguagePreference; label: string }> = [
  {
    value: 'auto',
    get label() {
      return m.like_the_browser();
    },
  },
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
];
