import type { DatabaseSync } from 'node:sqlite';
import type { AppSettings, CardLayoutPreference, FontSizePreference } from '#lib/types.js';

const KEY_FONT_SIZE = 'font_size';
const KEY_CARD_LAYOUT = 'card_layout';

function parseFontSize(val: string): FontSizePreference {
  if (val === 'small' || val === 'medium' || val === 'large') return val;
  return 'large';
}

function parseCardLayout(val: string): CardLayoutPreference {
  if (val === 'minimal' || val === 'standard' || val === 'detailed') return val;
  return 'standard';
}

function getMeta(db: DatabaseSync, key: string): string {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? '';
}

function setMeta(db: DatabaseSync, key: string, value: string): void {
  if (!value) {
    db.prepare('DELETE FROM app_meta WHERE key = ?').run(key);
    return;
  }
  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export function getPublicSettings(db: DatabaseSync): AppSettings {
  return {
    fontSize: parseFontSize(getMeta(db, KEY_FONT_SIZE)),
    cardLayout: parseCardLayout(getMeta(db, KEY_CARD_LAYOUT)),
  };
}

export function updateSettings(
  db: DatabaseSync,
  input: { fontSize?: FontSizePreference; cardLayout?: CardLayoutPreference },
): AppSettings {
  if (input.fontSize !== undefined) {
    setMeta(db, KEY_FONT_SIZE, input.fontSize);
  }
  if (input.cardLayout !== undefined) {
    setMeta(db, KEY_CARD_LAYOUT, input.cardLayout);
  }
  return getPublicSettings(db);
}
