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
