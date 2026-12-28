import { getFormatLocale } from '#lib/format-locale.js';

/** Formats a UTC time from the database (YYYY-MM-DD HH:MM:SS) in the time zone of the reader. */
export function formatTime(value: string, now = new Date()): string {
  const date = parseTime(value);
  return date.toLocaleString(getFormatLocale(), {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Like `formatTime`, but only the day. */
export function formatDay(value: string, now = new Date()): string {
  const date = parseTime(value);
  return date.toLocaleDateString(getFormatLocale(), {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

/** Turns a UTC time from the database into the value of a `datetime` attribute. */
export function isoTime(value: string): string {
  return parseTime(value).toISOString();
}

export function parseTime(value: string): Date {
  return new Date(`${value.replace(' ', 'T')}Z`);
}
