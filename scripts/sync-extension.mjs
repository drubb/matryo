// Writes extension/lib/url.js from src/lib/url.ts, so app and extension share one implementation.
import fs from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';

const SOURCE = fileURLToPath(new URL('../src/lib/url.ts', import.meta.url));
const TARGET = fileURLToPath(new URL('../extension/lib/url.js', import.meta.url));

export async function buildExtensionUrlModule() {
  const source = await fs.readFile(SOURCE, 'utf8');
  const code = stripTypeScriptTypes(source).replace(
    /^\/\/ .*\n/,
    '// Generated from src/lib/url.ts by `pnpm extension:sync`. Do not edit.\n',
  );
  return prettier.format(code, { ...(await prettier.resolveConfig(TARGET)), parser: 'babel' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await fs.writeFile(TARGET, await buildExtensionUrlModule());
  console.log('[extension] Updated extension/lib/url.js');
}
