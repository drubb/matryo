import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync } from 'node:sqlite';
import { overwriteGetFormatLocale } from '#lib/format-locale.js';
import {
  baseLocale,
  extractLocaleFromHeader,
  overwriteGetLocale,
  type Locale,
} from '#lib/paraglide/runtime.js';
import type { Actor } from './access.js';
import { getLanguage, getSeenLocale, setSeenLocale } from './settings.js';

const current = new AsyncLocalStorage<{ locale: Locale; format: string }>();
overwriteGetLocale(() => current.getStore()?.locale ?? baseLocale);
overwriteGetFormatLocale(() => current.getStore()?.format ?? baseLocale);

/** Runs something whose messages are in this language. Dates can also have a region (`format`). */
export const withLocale = <T>(locale: Locale, run: () => T, format: string = locale): T =>
  current.run({ locale, format }, run);

/** The language for an answer: the choice of the user, or else what the browser prefers. */
export function localeOfRequest(db: DatabaseSync, user: Actor | null, request: Request): Locale {
  const language = user ? getLanguage(db, user) : 'auto';
  return language === 'auto' ? (extractLocaleFromHeader(request) ?? baseLocale) : language;
}

/**
 * The language with the region that the browser prefers for it, such as `de-AT`. Other languages of
 * the browser do not count, or a German page would have English dates.
 */
export function formatLocaleOfRequest(request: Request, locale: Locale): string {
  const preferred = (request.headers.get('accept-language') ?? '')
    .split(',')
    .map((part) => {
      const [tag, quality] = part.split(';q=');
      return { tag: parseTag(tag.trim()), quality: Number(quality ?? 1) };
    })
    .filter(({ tag, quality }) => tag?.language === locale && quality > 0)
    .toSorted((a, b) => b.quality - a.quality)[0]?.tag;
  return preferred?.region ? `${locale}-${preferred.region}` : locale;
}

function parseTag(tag: string): Intl.Locale | null {
  try {
    return new Intl.Locale(tag);
  } catch {
    return null; // `*`, or something invalid
  }
}

/** The language for messages to somebody whose browser did not ask for them, such as push messages. */
export function localeOf(db: DatabaseSync, user: Actor): Locale {
  const language = getLanguage(db, user);
  return language === 'auto' ? (getSeenLocale(db, user) ?? baseLocale) : language;
}

/** Remembers the language of the browser for `localeOf`. */
export function rememberLocale(db: DatabaseSync, user: Actor): void {
  const locale = current.getStore()?.locale;
  if (locale && locale !== getSeenLocale(db, user)) setSeenLocale(db, user, locale);
}
