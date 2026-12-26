import fs from 'node:fs';
import path from 'node:path';
import { createBackup } from './create-backup.mjs';

const dbPath = path.resolve(process.env.DATABASE_PATH?.trim() || './data/matryo.db');
if (!fs.existsSync(dbPath)) {
  console.error(`[backup] Database not found: ${dbPath}`);
  process.exit(1);
}

try {
  const target = await createBackup({
    dbPath,
    outRoot: path.resolve(process.argv[2] || './backups'),
    prefix: 'matryo-backup-',
  });
  console.log(`[backup] Created consistent backup at ${target}`);
} catch (err) {
  console.error(`[backup] ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
}
