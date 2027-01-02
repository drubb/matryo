import type { DatabaseSync } from 'node:sqlite';
import { ownerIdOf, toDbId, type Actor } from './access.js';
import { getDb, withTransaction } from './db.js';
import { notifyInbox } from './events.js';
import { startJob } from './jobs.js';
import { listWork } from './my-work.js';
import { queuePush } from './push.js';
import { getPublicSettings, remindedUntil, setRemindedUntil } from './settings.js';

const CHECK_EVERY_MS = 60 * 1000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** The calendar day and the hour that a clock in the time zone shows. */
export function localTime(now: Date, timeZone: string): { day: string; hour: number } {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    });
    formats.set(timeZone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** Calendar days have no time zone, so this counts in UTC, where all days have 24 hours. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Puts entries that are due into the inbox, once a day for each user at the hour they chose. The
 * last day is stored, so days on which the server was off are made up for, and nothing comes twice.
 */
export function sendReminders(db: DatabaseSync, now = new Date()): void {
  const users = db
    .prepare('SELECT id, root_board_id, disabled_at FROM users ORDER BY id')
    .all() as Array<{ id: number; root_board_id: string; disabled_at: string | null }>;
  for (const row of users) {
    const user: Actor = { id: row.id, rootBoardId: row.root_board_id };
    const settings = getPublicSettings(db, user);
    // Unknown until the user opens Matryo
    if (!settings.timeZone) continue;
    const { day: today, hour } = localTime(now, settings.timeZone);
    const day = hour >= settings.reminderHour ? today : addDays(today, -1);
    const until = remindedUntil(db, user);
    if (until && day <= until) continue;
    withTransaction(db, () => {
      setRemindedUntil(db, user, day);
      // The first time only sets the start, or everything from the past would arrive at once.
      if (!until || !settings.reminders || row.disabled_at) return;
      remind(db, user, addDays(until, 1), addDays(day, settings.reminderDays));
    });
  }
}

function remind(db: DatabaseSync, user: Actor, from: string, to: string): void {
  const insert = db.prepare(
    `INSERT INTO inbox_items (user_id, entry_id, kind, due_date)
     SELECT ?1, ?2, 'due', ?3 WHERE NOT EXISTS (
       SELECT 1 FROM inbox_items
       WHERE user_id = ?1 AND entry_id = ?2 AND kind = 'due' AND due_date = ?3)`,
  );
  let added = 0;
  // Newest items come first, so what is due first is added last.
  // Those for entries that are done only show up if the entry is opened again.
  for (const item of listWork(db, user, { includeDone: true }).toReversed()) {
    if (!item.dueDate || item.dueDate < from || item.dueDate > to) continue;
    const entryId = toDbId(user, item.id);
    const isMine =
      item.isAssigned || (item.assignees.length === 0 && ownerIdOf(db, entryId) === user.id);
    if (!isMine) continue;
    const { changes, lastInsertRowid } = insert.run(user.id, entryId, item.dueDate);
    if (Number(changes) === 0 || item.isDone) continue;
    added++;
    queuePush(db, user, Number(lastInsertRowid));
  }
  if (added > 0) notifyInbox([user.id]);
}

/** Does not wait for a request, since nobody may be using Matryo when something is due. */
export function scheduleReminders(): void {
  startJob('Reminders', CHECK_EVERY_MS, () => sendReminders(getDb()));
}
