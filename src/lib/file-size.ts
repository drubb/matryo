import { m } from '#lib/paraglide/messages.js';
import { getFormatLocale } from '#lib/format-locale.js';

const UNITS = ['', 'KB', 'MB', 'GB'];

/** Shows a size for people, such as `1.4 MB`. */
export function formatFileSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // Rounded first, so that nothing is shown as `1024 KB`
  while (Math.round(value * 10) / 10 >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return m.count_bytes({ count: Math.round(value) });
  const digits = value >= 100 ? 0 : 1;
  return `${value.toLocaleString(getFormatLocale(), { maximumFractionDigits: digits, useGrouping: false })} ${UNITS[unit]}`;
}
