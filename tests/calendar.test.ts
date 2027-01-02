import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createApiToken, getUserByApiToken, listApiTokens } from '../src/lib/server/auth.js';
import { createEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { createCalendar } from '../src/lib/server/calendar.js';
import { openDatabase } from '../src/lib/server/db.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { addUser, openTestDb, UNDO_SINCE_V11 } from './helpers.js';

let db: DatabaseSync;
let me: Actor;

const NOW = new Date('2026-02-03T04:05:06.789Z');
const calendar = (actor = me, onlyAssigned = false) =>
  createCalendar(db, actor, { origin: 'https://matryo.example', onlyAssigned, now: NOW });

function add(
  boardId: string,
  title: string,
  dueDate: string | null,
  type: 'card' | 'board' = 'card',
) {
  const column = getBoardDetail(db, me, boardId).columns[0].id;
  const { id } = createEntry(db, me, column, { type, title });
  if (dueDate) updateEntry(db, me, id, { dueDate });
  return id;
}

/** Reads the feed like a calendar app: joins folded lines and undoes the escaping. */
function read(text: string) {
  const events: Array<Record<string, string>> = [];
  for (const line of text.replaceAll('\r\n ', '').split('\r\n')) {
    const [, key, value] = /^([^:]*):(.*)$/s.exec(line) ?? [];
    if (line === 'BEGIN:VEVENT') events.push({});
    else if (key && events.length > 0) {
      events.at(-1)![key] = value.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
    }
  }
  return events;
}
const titles = (text: string) => read(text).map((event) => event.SUMMARY);

beforeEach(() => {
  ({ db, me } = openTestDb());
});

describe('schema v10', () => {
  it('keeps the tokens that exist', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-calendar-'));
    try {
      const file = path.join(dir, 'matryo.db');
      ({ db, me } = openTestDb(file));
      const expiresAt = '2099-01-01T00:00:00.000Z';
      const { token } = createApiToken(db, me.id, { name: 'Script', scope: 'read', expiresAt });
      createApiToken(db, me.id, { name: 'Chrome', scope: 'extension' });
      getUserByApiToken(db, token);
      const before = listApiTokens(db, me.id);
      expect(before[1]).toMatchObject({ name: 'Script', lastUsedAt: expect.any(String) });
      db.exec(`${UNDO_SINCE_V11} PRAGMA user_version = 9`);
      db.close();
      db = openDatabase(file);
      expect(listApiTokens(db, me.id)).toEqual(before);
      expect(getUserByApiToken(db, token)).toMatchObject({ scope: 'read' });
      db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('calendar feed', () => {
  it('has an event that lasts one day for every due entry', () => {
    const card = add(ROOT_BOARD_ID, 'Taxes', '2026-02-28');
    const board = add(ROOT_BOARD_ID, 'Project', '2026-12-31', 'board');
    add(ROOT_BOARD_ID, 'Someday', null);
    updateEntry(db, me, add(ROOT_BOARD_ID, 'Gone', '2026-01-01'), { archived: true });

    const text = calendar();
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:.*\r\n/);
    expect(text).toMatch(/END:VEVENT\r\nEND:VCALENDAR\r\n$/);
    expect(read(text)).toEqual([
      {
        UID: `${card}@matryo`,
        DTSTAMP: '20260203T040506Z',
        'DTSTART;VALUE=DATE': '20260228',
        'DTEND;VALUE=DATE': '20260301',
        SUMMARY: 'Taxes',
        DESCRIPTION: `Home › To Do\nhttps://matryo.example/#entry-${card}`,
        URL: `https://matryo.example/#entry-${card}`,
        TRANSP: 'TRANSPARENT',
        END: 'VEVENT',
      },
      expect.objectContaining({
        'DTEND;VALUE=DATE': '20270101',
        URL: `https://matryo.example/boards/${board}`,
      }),
    ]);
  });

  it('keeps entries that are done, with a mark behind the title', () => {
    updateEntry(db, me, add(ROOT_BOARD_ID, 'Taxes', '2026-02-28'), { isDone: true });
    add(ROOT_BOARD_ID, 'Rent', '2026-03-01');
    expect(titles(calendar())).toEqual(['Taxes ✓', 'Rent']);
  });

  it('keeps special characters and long titles intact', () => {
    const special = String.raw`a, b; c\n "d" \ END:VEVENT`;
    const long = 'Zürich 🧾 '.repeat(20).trim();
    const lines = 'One\r\nBEGIN:VEVENT\u0007';
    for (const [i, title] of [special, long, lines].entries()) {
      add(ROOT_BOARD_ID, title, `2026-03-0${i + 1}`);
    }
    const text = calendar();
    expect(titles(text)).toEqual([special, long, 'One\nBEGIN:VEVENT']);
    expect(text.match(/^BEGIN:VEVENT/gm)).toHaveLength(3);
    for (const line of text.split('\r\n')) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
      expect(line).not.toMatch(/[\r\n\uFFFD]/);
    }
  });

  it('can leave out what others take care of on shared boards', () => {
    const guest = addUser(db, 'guest');
    const shared = add(ROOT_BOARD_ID, 'Shared', null, 'board');
    setBoardMember(db, me, shared, guest.id, 'viewer');
    add(ROOT_BOARD_ID, 'Private', '2026-03-01');
    add(shared, 'Open', '2026-03-02');
    updateEntry(db, me, add(shared, 'Mine', '2026-03-03'), { assigneeIds: [me.id] });

    expect(titles(calendar())).toEqual(['Private', 'Open', 'Mine']);
    expect(titles(calendar(me, true))).toEqual(['Private', 'Mine']);
    expect(titles(calendar(guest))).toEqual(['Open', 'Mine']);
    expect(titles(calendar(guest, true))).toEqual([]);
    expect(calendar(guest)).not.toContain('Home');
  });
});
