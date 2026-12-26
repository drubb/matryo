import fs from 'node:fs/promises';
import { expect, it } from 'vitest';
import { LABEL_COLORS, LABEL_COLOR_MENU } from '#lib/label-colors.js';

const css = await fs.readFile(new URL('../src/app.css', import.meta.url), 'utf8');

function find(pattern: RegExp): string[] {
  const match = css.match(pattern);
  if (!match) throw new Error(`${pattern} not found in app.css`);
  return match.slice(1);
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** Same as `color-mix(in srgb, color share, background)`. */
const mix = (color: number[], background: number[], share: number) =>
  color.map((channel, i) => channel * share + background[i] * (1 - share));

function luminance(color: number[]): number {
  const [r, g, b] = color.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number[], b: number[]): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

it('offers every label color in the menu', () => {
  expect([...LABEL_COLOR_MENU].sort()).toEqual([...LABEL_COLORS].sort());
});

it.each(LABEL_COLORS)('keeps the text on %s labels readable (WCAG 1.4.3)', (color) => {
  const hues = find(
    new RegExp(
      `\\[data-color='${color}'\\] \\{\\s*--label-hue: light-dark\\((#\\w{6}), (#\\w{6})\\)`,
    ),
  );
  const tints = [
    ...find(/\.label-chip\.border \{[^}]*background-color: [^;]*var\(--label-hue\) (\d+)%/),
    ...find(/\.label-chip\[data-checked\] \{[^}]*background-color: [^;]*var\(--label-hue\) (\d+)%/),
  ];
  for (const [i, theme] of ['light', 'dark'].entries()) {
    const [text] = find(new RegExp(`--text-primary-${theme}: (#\\w{6})`));
    const [surface] = find(new RegExp(`--bg-surface-${theme}: (#\\w{6})`));
    for (const tint of tints) {
      const chip = mix(rgb(hues[i]), rgb(surface), Number(tint) / 100);
      expect(contrast(rgb(text), chip), `${theme}, ${tint}%`).toBeGreaterThanOrEqual(4.5);
    }
  }
});
