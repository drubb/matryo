import type { DatabaseSync } from 'node:sqlite';
import type { Actor } from './access.js';
import type { AppSettings, CardLayoutPreference, FontSizePreference } from '#lib/types.js';

const KEY_FONT_SIZE = 'font_size';
const KEY_CARD_LAYOUT = 'card_layout';
const KEY_SINGLE_KEY_SHORTCUTS = 'single_key_shortcuts';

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

export function getPublicSettings(db: DatabaseSync, actor: Actor): AppSettings {
  return {
    fontSize: parseFontSize(getSetting(db, actor.id, KEY_FONT_SIZE)),
    cardLayout: parseCardLayout(getSetting(db, actor.id, KEY_CARD_LAYOUT)),
    singleKeyShortcuts: getSetting(db, actor.id, KEY_SINGLE_KEY_SHORTCUTS) !== 'off',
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
  if (input.singleKeyShortcuts !== undefined) {
    setSetting(db, actor.id, KEY_SINGLE_KEY_SHORTCUTS, input.singleKeyShortcuts ? 'on' : 'off');
  }
  return getPublicSettings(db, actor);
}
