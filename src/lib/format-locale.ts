import { getLocale } from '#lib/paraglide/runtime.js';

let read: () => string = getLocale;

/**
 * The language for dates, times, and numbers. It has the region of the browser, such as `en-GB`,
 * if the browser uses the language of the app.
 */
export const getFormatLocale = (): string => read();

export function overwriteGetFormatLocale(getFormat: () => string): void {
  read = getFormat;
}
