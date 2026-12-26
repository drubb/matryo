// Kept apart from types.ts, which would pull zod into the browser bundle.
export const LABEL_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
] as const;
export type LabelColor = (typeof LABEL_COLORS)[number];
