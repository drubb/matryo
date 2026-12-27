import { overwriteGetFormatLocale } from '#lib/format-locale.js';
import { baseLocale, isLocale, overwriteGetLocale } from '#lib/paraglide/runtime.js';

// The server decides about the language and its region, see src/lib/server/locale.ts
const { lang } = document.documentElement;
const [language] = lang.split('-');
const locale = isLocale(language) ? language : baseLocale;
overwriteGetLocale(() => locale);
overwriteGetFormatLocale(() => lang || locale);
