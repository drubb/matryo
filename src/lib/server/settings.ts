import type { DatabaseSync } from 'node:sqlite';
import { isLocale, type Locale } from '#lib/paraglide/runtime.js';
import type { Actor } from './access.js';
import type {
  AppSettings,
  CardLayoutPreference,
  FontSizePreference,
  InboxKind,
  LanguagePreference,
} from '#lib/types.js';

const KEY_LANGUAGE = 'language';
/** Not a preference. The language of the last page that was opened. */
const KEY_SEEN_LOCALE = 'seen_locale';
const KEY_FONT_SIZE = 'font_size';
const KEY_CARD_LAYOUT = 'card_layout';
const KEY_REMINDER_DAYS = 'reminder_days';
const KEY_REMINDER_HOUR = 'reminder_hour';
const KEY_TIME_ZONE = 'time_zone';
/** Not a preference. The last day that reminders were sent for. */
const KEY_REMINDED_UNTIL = 'reminded_until';
const DEFAULT_REMINDER_HOUR = 9;
/** Settings that are on until somebody turns them off. */
const SWITCHES = {
  singleKeyShortcuts: 'single_key_shortcuts',
  inboxAssigned: 'inbox_assigned',
  inboxCommented: 'inbox_commented',
  inboxShared: 'inbox_shared',
  reminders: 'reminders',
} as const;
type Switch = keyof typeof SWITCHES;

const INBOX_SWITCHES: Record<InboxKind, Switch> = {
  assigned: 'inboxAssigned',
  commented: 'inboxCommented',
  shared: 'inboxShared',
  access: 'inboxShared',
  due: 'reminders',
};

function parseFontSize(val: string): FontSizePreference {
  if (val === 'small' || val === 'medium' || val === 'large') return val;
  return 'large';
}

function parseCardLayout(val: string): CardLayoutPreference {
  if (val === 'minimal' || val === 'standard' || val === 'detailed') return val;
  return 'standard';
}

function getSetting(db: DatabaseSync, userId: number, key: string): string {
  const row = db
    .prepare('SELECT value FROM user_settings WHERE user_id = ? AND key = ?')
    .get(userId, key) as { value: string } | undefined;
  return row?.value ?? '';
}

function setSetting(db: DatabaseSync, userId: number, key: string, value: string): void {
  db.prepare(
    `INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`,
  ).run(userId, key, value);
}

const isOn = (db: DatabaseSync, userId: number, name: Switch): boolean =>
  getSetting(db, userId, SWITCHES[name]) !== 'off';

export function wantsInboxItem(db: DatabaseSync, userId: number, kind: InboxKind): boolean {
  return isOn(db, userId, INBOX_SWITCHES[kind]);
}

export function getLanguage(db: DatabaseSync, actor: Actor): LanguagePreference {
  const value = getSetting(db, actor.id, KEY_LANGUAGE);
  return isLocale(value) ? value : 'auto';
}

export function getSeenLocale(db: DatabaseSync, actor: Actor): Locale | null {
  const value = getSetting(db, actor.id, KEY_SEEN_LOCALE);
  return isLocale(value) ? value : null;
}

export const setSeenLocale = (db: DatabaseSync, actor: Actor, locale: Locale): void =>
  setSetting(db, actor.id, KEY_SEEN_LOCALE, locale);

export function getPublicSettings(db: DatabaseSync, actor: Actor): AppSettings {
  return {
    language: getLanguage(db, actor),
    fontSize: parseFontSize(getSetting(db, actor.id, KEY_FONT_SIZE)),
    cardLayout: parseCardLayout(getSetting(db, actor.id, KEY_CARD_LAYOUT)),
    singleKeyShortcuts: isOn(db, actor.id, 'singleKeyShortcuts'),
    inboxAssigned: isOn(db, actor.id, 'inboxAssigned'),
    inboxCommented: isOn(db, actor.id, 'inboxCommented'),
    inboxShared: isOn(db, actor.id, 'inboxShared'),
    reminders: isOn(db, actor.id, 'reminders'),
    reminderDays: Number(getSetting(db, actor.id, KEY_REMINDER_DAYS)),
    reminderHour: Number(getSetting(db, actor.id, KEY_REMINDER_HOUR) || DEFAULT_REMINDER_HOUR),
    timeZone: getSetting(db, actor.id, KEY_TIME_ZONE) || null,
  };
}

export function updateSettings(
  db: DatabaseSync,
  actor: Actor,
  input: Partial<AppSettings>,
): AppSettings {
  if (input.language !== undefined) {
    setSetting(db, actor.id, KEY_LANGUAGE, input.language);
  }
  if (input.fontSize !== undefined) {
    setSetting(db, actor.id, KEY_FONT_SIZE, input.fontSize);
  }
  if (input.cardLayout !== undefined) {
    setSetting(db, actor.id, KEY_CARD_LAYOUT, input.cardLayout);
  }
  for (const [name, key] of Object.entries(SWITCHES) as Array<[Switch, string]>) {
    const value = input[name];
    if (value !== undefined) setSetting(db, actor.id, key, value ? 'on' : 'off');
  }
  if (input.reminderDays !== undefined) {
    setSetting(db, actor.id, KEY_REMINDER_DAYS, String(input.reminderDays));
  }
  if (input.reminderHour !== undefined) {
    setSetting(db, actor.id, KEY_REMINDER_HOUR, String(input.reminderHour));
  }
  if (input.timeZone) setSetting(db, actor.id, KEY_TIME_ZONE, input.timeZone);
  return getPublicSettings(db, actor);
}

export const remindedUntil = (db: DatabaseSync, actor: Actor): string | null =>
  getSetting(db, actor.id, KEY_REMINDED_UNTIL) || null;

export const setRemindedUntil = (db: DatabaseSync, actor: Actor, day: string): void =>
  setSetting(db, actor.id, KEY_REMINDED_UNTIL, day);
