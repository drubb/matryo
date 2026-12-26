import fs from 'node:fs/promises';
import { expect, it } from 'vitest';
import { buildExtensionUrlModule } from '../scripts/sync-extension.mjs';

it('keeps the extension copy of url.ts up to date (run `pnpm extension:sync`)', async () => {
  const committed = await fs.readFile(new URL('../extension/lib/url.js', import.meta.url), 'utf8');
  expect(committed).toBe(await buildExtensionUrlModule());
});

it('gives the extension the same version as Matryo', async () => {
  const readJson = async (path: string) =>
    JSON.parse(await fs.readFile(new URL(path, import.meta.url), 'utf8'));
  const { version } = await readJson('../package.json');
  const manifest = await readJson('../extension/manifest.json');
  // Chrome only allows numbers in `version`, so 2.1.0-beta.1 becomes 2.1.0 plus a `version_name`.
  expect(manifest.version).toBe(version.split('-')[0]);
  expect(manifest.version_name ?? manifest.version).toBe(version);
});
