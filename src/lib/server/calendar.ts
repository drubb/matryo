import type { DatabaseSync } from 'node:sqlite';
import { version } from '../../../package.json';
import { entryHref } from '#lib/hrefs.js';
import { toDbId, type Actor } from './access.js';
import { listWork } from './my-work.js';

const MAX_LINE_BYTES = 75;

/** Text values must not contain line breaks, and some characters have a meaning. */
function escapeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .replace(/[\\;,]/g, '\\$&')
    .replace(/\n/g, '\\n');
}

/** Breaks long lines as RFC 5545 asks for, but never within a character. */
function foldLine(line: string): string {
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > MAX_LINE_BYTES) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

const toDate = (isoDate: string) => isoDate.replaceAll('-', '');

function dayAfter(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Lists everything with a due date as a calendar (RFC 5545), with one event a day long for each. */
export function createCalendar(
  db: DatabaseSync,
  actor: Actor,
  {
    origin,
    onlyAssigned = false,
    now = new Date(),
  }: {
    origin: string;
    /** Leaves out entries on shared boards that are not assigned to the user. */
    onlyAssigned?: boolean;
    now?: Date;
  },
): string {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const events = listWork(db, actor, { includeDone: true }).flatMap((item) => {
    if (!item.dueDate || (onlyAssigned && item.isShared && !item.isAssigned)) return [];
    const link = origin + entryHref(item);
    return [
      'BEGIN:VEVENT',
      `UID:${escapeText(toDbId(actor, item.id))}@matryo`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${toDate(item.dueDate)}`,
      `DTEND;VALUE=DATE:${toDate(dayAfter(item.dueDate))}`,
      `SUMMARY:${escapeText(item.isDone ? `${item.title} ✓` : item.title)}`,
      // Not as LOCATION, since calendar apps look that up on a map
      `DESCRIPTION:${escapeText([...(item.location ? [item.location] : []), link].join('\n'))}`,
      `URL:${link}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    ];
  });
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//Matryo//Matryo ${version}//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'NAME:Matryo',
    'X-WR-CALNAME:Matryo',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...events,
    'END:VCALENDAR',
    '',
  ]
    .map(foldLine)
    .join('\r\n');
}
