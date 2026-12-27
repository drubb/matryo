import { m } from '#lib/paraglide/messages.js';

// Kept apart from types.ts, which would pull zod into the browser bundle.
// New labels get these colors in this order. The shades are in app.css.
export const LABEL_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
  'brown',
  'lime',
  'sky',
] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];

export const COLOR_NAMES: Record<LabelColor, () => string> = {
  gray: m.color_gray,
  red: m.color_red,
  orange: m.color_orange,
  yellow: m.color_yellow,
  green: m.color_green,
  teal: m.color_teal,
  blue: m.color_blue,
  purple: m.color_purple,
  pink: m.color_pink,
  brown: m.color_brown,
  lime: m.color_lime,
  sky: m.color_sky,
};

/** The same colors sorted by hue, for menus. */
export const LABEL_COLOR_MENU: readonly LabelColor[] = [
  'gray',
  'brown',
  'red',
  'orange',
  'yellow',
  'lime',
  'green',
  'teal',
  'sky',
  'blue',
  'purple',
  'pink',
];
