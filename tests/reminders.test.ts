import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createEntry, deleteEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { countUnread, listInbox, markAsRead } from '../src/lib/server/inbox.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { addDays, localTime, sendReminders } from '../src/lib/server/reminders.js';
import { updateSettings } from '../src/lib/server/settings.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { updateSettingsSchema } from '../src/lib/server/schemas.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let anna: Actor;
let board: string;

const firstColumn = (id: string) => getBoardDetail(db, me, id).columns[0].id;
function due(title: string, dueDate: string, boardId = ROOT_BOARD_ID, ...assignees: Actor[]) {
  const { id } = createEntry(db, me, firstColumn(boardId), { type: 'card', title });
  return updateEntry(db, me, id, { dueDate, assigneeIds: assignees.map((a) => a.id) }).id;
}
const reminders = (actor = me) =>
  listInbox(db, actor)
    .items.filter((i) => i.kind === 'due')
    .map((i) => `${i.entry.title} ${i.dueDate}`);
/** Sends reminders at a UTC time. */
const at = (time: string) => sendReminders(db, new Date(`${time}:00Z`));

beforeEach(() => {
  ({ db, me } = openTestDb());
  anna = addUser(db, 'anna');
  board = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'board', title: 'B' }).id;
  setBoardMember(db, me, board, anna.id, 'editor');
  for (const user of [me, anna]) updateSettings(db, user, { timeZone: 'UTC' });
  at('2026-03-09T12:00');
});

describe('reminders', () => {
  it('come once, at the chosen hour', () => {
    due('A', '2026-03-10');
    at('2026-03-10T08:59');
    expect(reminders()).toEqual([]);
    at('2026-03-10T09:00');
    expect(reminders()).toEqual(['A 2026-03-10']);
    expect(countUnread(db, me)).toBe(1);
    at('2026-03-10T09:01');
    updateSettings(db, me, { reminderHour: 18 });
    at('2026-03-10T18:00');
    at('2026-03-11T18:00');
    expect(reminders()).toHaveLength(1);
  });

  it('come some days before, and once for each date', () => {
    updateSettings(db, me, { reminderDays: 3 });
    const id = due('A', '2026-03-13');
    due('B', '2026-03-12');
    due('Later', '2026-03-14');
    at('2026-03-10T09:00');
    // What is due first is at the top
    expect(reminders()).toEqual(['B 2026-03-12', 'A 2026-03-13']);
    // A new date takes back the reminder for the old one
    updateEntry(db, me, id, { dueDate: '2026-03-16' });
    expect(reminders()).toEqual(['B 2026-03-12']);
    markAsRead(db, me, { upTo: 1000 });
    at('2026-03-11T09:00');
    at('2026-03-13T09:00');
    expect(reminders()).toEqual(['A 2026-03-16', 'Later 2026-03-14', 'B 2026-03-12']);
  });

  it('make up for days on which the server was off, but do not start with the past', () => {
    due('Old', '2026-03-01');
    due('Today', '2026-03-09');
    due('Missed', '2026-03-11');
    due('Next', '2026-03-20');
    at('2026-03-15T07:00');
    expect(reminders()).toEqual(['Missed 2026-03-11']);

    const ben = addUser(db, 'ben');
    updateSettings(db, ben, { timeZone: 'UTC' });
    const { columns } = getBoardDetail(db, ben, ROOT_BOARD_ID);
    const { id } = createEntry(db, ben, columns[0].id, { type: 'card', title: 'X' });
    updateEntry(db, ben, id, { dueDate: '2026-03-15' });
    at('2026-03-15T10:00');
    expect(reminders(ben)).toEqual([]);
  });

  it('are for assigned entries, and for unassigned ones on own boards', () => {
    due('Nobody', '2026-03-10', board);
    due('Anna', '2026-03-10', board, anna);
    due('Both', '2026-03-10', board, anna, me);
    at('2026-03-10T09:00');
    expect(reminders().toSorted()).toEqual(['Both 2026-03-10', 'Nobody 2026-03-10']);
    expect(reminders(anna).toSorted()).toEqual(['Anna 2026-03-10', 'Both 2026-03-10']);
  });

  it('leave out archived entries, and do not come again after the trash', () => {
    const inside = due('Inside', '2026-03-10', board);
    const id = due('Archived', '2026-03-10');
    updateEntry(db, me, id, { archived: true });
    const trashed = due('Trashed', '2026-03-10');
    at('2026-03-10T09:00');
    expect(reminders().toSorted()).toEqual(['Inside 2026-03-10', 'Trashed 2026-03-10']);
    restoreFromTrash(db, me, deleteEntry(db, me, trashed));
    updateEntry(db, me, board, { archived: true });
    updateEntry(db, me, inside, { dueDate: '2026-03-11' });
    at('2026-03-11T09:00');
    expect(reminders()).toEqual(['Trashed 2026-03-10']);
  });

  it('wait while an entry is done, and come back when it is open again', () => {
    const open = due('Open', '2026-03-10');
    const done = due('Done', '2026-03-10');
    updateEntry(db, me, done, { isDone: true });
    at('2026-03-10T09:00');
    expect(reminders()).toEqual(['Open 2026-03-10']);

    // Also if a column does it
    const { columns } = getBoardDetail(db, me, ROOT_BOARD_ID);
    updateEntry(db, me, open, { columnId: columns.find((c) => c.marksDone)!.id });
    expect(reminders()).toEqual([]);
    expect(countUnread(db, me)).toBe(0);
    // What nobody could see is not marked as read either
    markAsRead(db, me, { upTo: 1000 });
    updateEntry(db, me, open, { columnId: columns[0].id });
    expect(reminders()).toEqual(['Open 2026-03-10']);
    expect(countUnread(db, me)).toBe(1);

    // The same if it was done while the reminders were sent
    updateEntry(db, me, done, { isDone: false });
    expect(reminders().toSorted()).toEqual(['Done 2026-03-10', 'Open 2026-03-10']);
    at('2026-03-11T09:00');
    expect(reminders()).toHaveLength(2);

    // Those that were read stay in the list, and a new date still removes the others
    markAsRead(db, me, { upTo: 1000 });
    updateEntry(db, me, open, { isDone: true });
    expect(reminders()).toHaveLength(2);
  });

  it('can be turned off, without a flood when they are turned on again', () => {
    updateSettings(db, me, { reminders: false });
    due('A', '2026-03-10');
    due('B', '2026-03-12');
    at('2026-03-10T09:00');
    at('2026-03-11T09:00');
    updateSettings(db, me, { reminders: true });
    at('2026-03-11T10:00');
    expect(reminders()).toEqual([]);
    at('2026-03-12T09:00');
    expect(reminders()).toEqual(['B 2026-03-12']);
  });

  it('wait until the time zone is known', () => {
    db.prepare(`DELETE FROM user_settings WHERE user_id = ? AND key = 'time_zone'`).run(me.id);
    due('A', '2026-03-10');
    at('2026-03-10T09:00');
    expect(reminders()).toEqual([]);
  });

  it('follow the clock of the user on both sides of UTC', () => {
    updateSettings(db, me, { timeZone: 'Pacific/Kiritimati' });
    updateSettings(db, anna, { timeZone: 'Pacific/Pago_Pago' });
    due('A', '2026-03-11', board, me, anna);
    // Both sides start with the day they are on
    at('2026-03-10T18:59');
    expect(reminders()).toEqual([]);
    at('2026-03-10T19:00'); // 9 AM on the 11th, at UTC+14
    expect([reminders().length, reminders(anna).length]).toEqual([1, 0]);
    at('2026-03-11T19:59');
    expect(reminders(anna)).toEqual([]);
    at('2026-03-11T20:00'); // 9 AM on the 11th, at UTC-11
    expect(reminders(anna)).toHaveLength(1);
  });

  it('follow daylight saving time, also for an hour that does not exist or comes twice', () => {
    // Clocks in Berlin jump from 2 to 3 AM on March 29 and back from 3 to 2 AM on October 25
    updateSettings(db, me, { timeZone: 'Europe/Berlin', reminderHour: 2 });
    due('Spring', '2026-03-29');
    due('Autumn', '2026-10-25');
    at('2026-03-29T00:59');
    expect(reminders()).toEqual([]);
    at('2026-03-29T01:00');
    expect(reminders()).toEqual(['Spring 2026-03-29']);
    at('2026-10-24T12:00');
    at('2026-10-24T23:59');
    expect(reminders()).toHaveLength(1);
    at('2026-10-25T00:00');
    at('2026-10-25T01:00');
    expect(reminders()).toEqual(['Autumn 2026-10-25', 'Spring 2026-03-29']);
  });
});

describe('days', () => {
  it('are read in a time zone and counted without one', () => {
    const now = new Date('2026-12-31T23:30:00Z');
    expect(localTime(now, 'UTC')).toEqual({ day: '2026-12-31', hour: 23 });
    expect(localTime(now, 'Asia/Kolkata')).toEqual({ day: '2027-01-01', hour: 5 });
    expect(localTime(new Date('2026-06-01T04:00:00Z'), 'America/New_York').hour).toBe(0);
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('need a time zone that exists', () => {
    expect(updateSettingsSchema.safeParse({ timeZone: 'Europe/Berlin' }).success).toBe(true);
    expect(updateSettingsSchema.safeParse({ timeZone: 'Mars/Base' }).success).toBe(false);
  });
});
