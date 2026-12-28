import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { m } from '../src/lib/paraglide/messages.js';
import { getLocale, locales } from '../src/lib/paraglide/runtime.js';
import { formatDueDate } from '../src/lib/due-date.js';
import { getFormatLocale } from '../src/lib/format-locale.js';
import { LANGUAGE_OPTIONS } from '../src/lib/language.js';
import { ROOT_BOARD_ID } from '../src/lib/server/access.js';
import { createEntry, getBoardDetail } from '../src/lib/server/boards.js';
import {
  formatLocaleOfRequest,
  localeOf,
  localeOfRequest,
  rememberLocale,
  withLocale,
} from '../src/lib/server/locale.js';
import { updateSettings } from '../src/lib/server/settings.js';
import { updateSettingsSchema } from '../src/lib/server/schemas.js';
import { openTestDb } from './helpers.js';

type Message = string | Array<{ declarations: string[]; match: Record<string, string> }>;

function readMessages(locale: string): Map<string, Message> {
  const file = new URL(`../messages/${locale}.json`, import.meta.url);
  const messages = Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')) as object);
  return new Map(messages.filter(([key]) => !key.startsWith('$')));
}

const textsOf = (message: Message) =>
  typeof message === 'string' ? [message] : Object.values(message[0].match);

/** The names in braces, with those that only decide between texts. */
function inputsOf(message: Message): string[] {
  const names = textsOf(message).flatMap((text) => text.match(/(?<=\{)[#/]?\w+(?=\})/g) ?? []);
  const declared =
    typeof message === 'string'
      ? []
      : message[0].declarations.flatMap((d) => /^input (\w+)/.exec(d)?.[1] ?? []);
  return [...new Set([...names, ...declared])].toSorted();
}

const request = (language: string) =>
  new Request('http://localhost/', { headers: { 'Accept-Language': language } });

describe('messages', () => {
  const english = readMessages('en');

  it.each(locales.filter((l) => l !== 'en'))('are complete in the language %s', (locale) => {
    const messages = readMessages(locale);
    expect([...messages.keys()].toSorted()).toEqual([...english.keys()].toSorted());
    for (const [key, message] of messages) {
      expect({ key, inputs: inputsOf(message) }).toEqual({
        key,
        inputs: inputsOf(english.get(key)!),
      });
      for (const text of textsOf(message)) expect(text.trim(), key).not.toBe('');
    }
  });

  it('exist for every language that can be chosen', () => {
    const choices = LANGUAGE_OPTIONS.map((o) => o.value);
    expect(choices.toSorted()).toEqual(['auto', ...locales].toSorted());
    for (const language of choices) {
      expect(updateSettingsSchema.safeParse({ language }).success).toBe(true);
    }
    expect(updateSettingsSchema.safeParse({ language: 'xx' }).success).toBe(false);
  });

  it('use the right article in German', () => {
    withLocale('de', () => {
      expect(m.activity_deleted({ type: 'link', title: 'A' })).toBe('hat den Link A gelöscht');
      expect(m.activity_deleted({ type: 'card', title: 'A' })).toBe('hat die Karte A gelöscht');
      expect(m.count_entries({ count: 1 })).toBe('1 Eintrag');
      expect(m.count_entries({ count: 2 })).toBe('2 Einträge');
    });
  });
});

describe('the language', () => {
  it('follows the browser until the user chooses one', () => {
    const { db, me } = openTestDb();
    expect(localeOfRequest(db, null, request('de-AT,de;q=0.9,en;q=0.8'))).toBe('de');
    expect(localeOfRequest(db, me, request('fr,de;q=0.5'))).toBe('de');
    expect(localeOfRequest(db, me, request('fr'))).toBe('en');
    expect(localeOfRequest(db, me, new Request('http://localhost/'))).toBe('en');

    expect(updateSettings(db, me, { language: 'de' }).language).toBe('de');
    expect(localeOfRequest(db, me, request('en'))).toBe('de');
    expect(updateSettings(db, me, { language: 'auto' }).language).toBe('auto');
    expect(localeOfRequest(db, me, request('en'))).toBe('en');
  });

  it('has the region of the browser for dates, if the browser uses the same language', () => {
    const formatOf = (header: string, locale: 'en' | 'de') =>
      formatLocaleOfRequest(request(header), locale);
    expect(formatOf('en-GB,en;q=0.9', 'en')).toBe('en-GB');
    expect(formatOf('de-AT,de;q=0.9', 'de')).toBe('de-AT');
    expect(formatOf('en-US;q=0.5,en-AU', 'en')).toBe('en-AU');
    expect(formatOf('en-US,en;q=0.9,de-CH;q=0.8', 'de')).toBe('de-CH');
    expect(formatOf('en-US,en;q=0.9', 'de')).toBe('de');
    expect(formatOf('de', 'de')).toBe('de');
    expect(formatOf('en-GB;q=0,en-"><b>,*,;q=x', 'en')).toBe('en');
    expect(formatLocaleOfRequest(new Request('http://localhost/'), 'en')).toBe('en');

    const now = new Date(2027, 5, 1);
    const day = () => `${getFormatLocale()}: ${formatDueDate('2027-01-31', now)}`;
    expect(withLocale('en', day)).toBe('en: Jan 31');
    expect(withLocale('en', day, 'en-GB')).toBe('en-GB: 31 Jan');
    expect(withLocale('de', day, 'de-AT')).toBe('de-AT: 31. Jän.');
  });

  it('of the last page is used for messages in the background', () => {
    const { db, me } = openTestDb();
    expect(localeOf(db, me)).toBe('en');
    withLocale('de', () => rememberLocale(db, me));
    expect(localeOf(db, me)).toBe('de');
    updateSettings(db, me, { language: 'en' });
    expect(localeOf(db, me)).toBe('en');
  });

  it('stays apart for requests at the same time', async () => {
    const answer = (locale: 'en' | 'de', ms: number) =>
      withLocale(locale, async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return `${getLocale()} ${m.trash()} ${formatDueDate('2020-12-31')}`;
      });
    const [german, english] = await Promise.all([answer('de', 5), answer('en', 1)]);
    expect(german).toMatch(/^de Papierkorb 31\. Dez/);
    expect(english).toMatch(/^en Trash Dec 31/);
    expect(getLocale()).toBe('en');
  });

  it('decides about the columns of new boards', () => {
    const { db, me } = openTestDb();
    const [column] = getBoardDetail(db, me, ROOT_BOARD_ID).columns;
    const board = withLocale('de', () =>
      createEntry(db, me, column.id, { type: 'board', title: 'Haus' }),
    );
    const { columns } = getBoardDetail(db, me, board.id);
    expect(columns.map((c) => c.title)).toEqual(['Zu erledigen', 'In Arbeit', 'Erledigt']);
  });
});
