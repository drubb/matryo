import type { DatabaseSync } from 'node:sqlite';
import type { Actor } from './access.js';
import type {
  AppSettings,
  CardLayoutPreference,
  FontSizePreference,
  InboxKind,
} from '#lib/types.js';

const KEY_FONT_SIZE = 'font_size';
const KEY_CARD_LAYOUT = 'card_layout';
/** Settings that are on until somebody turns them off. */
const SWITCHES = {
  singleKeyShortcuts: 'single_key_shortcuts',
  inboxAssigned: 'inbox_assigned',
  inboxCommented: 'inbox_commented',
  inboxShared: 'inbox_shared',
} as const;
type Switch = keyof typeof SWITCHES;

const INBOX_SWITCHES: Record<InboxKind, Switch> = {
  assigned: 'inboxAssigned',
  commented: 'inboxCommented',
  shared: 'inboxShared',
  access: 'inboxShared',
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

export function getPublicSettings(db: DatabaseSync, actor: Actor): AppSettings {
  return {
    fontSize: parseFontSize(getSetting(db, actor.id, KEY_FONT_SIZE)),
    cardLayout: parseCardLayout(getSetting(db, actor.id, KEY_CARD_LAYOUT)),
    singleKeyShortcuts: isOn(db, actor.id, 'singleKeyShortcuts'),
    inboxAssigned: isOn(db, actor.id, 'inboxAssigned'),
    inboxCommented: isOn(db, actor.id, 'inboxCommented'),
    inboxShared: isOn(db, actor.id, 'inboxShared'),
  };
}

export function updateSettings(
  db: DatabaseSync,
  actor: Actor,
  input: Partial<AppSettings>,
): AppSettings {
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
  return getPublicSettings(db, actor);
}
