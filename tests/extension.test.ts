import fs from 'node:fs/promises';
import { expect, it } from 'vitest';
import { buildExtensionUrlModule } from '../scripts/sync-extension.mjs';

it('keeps the extension copy of url.ts up to date (run `pnpm extension:sync`)', async () => {
  const committed = await fs.readFile(new URL('../extension/lib/url.js', import.meta.url), 'utf8');
  expect(committed).toBe(await buildExtensionUrlModule());
});
