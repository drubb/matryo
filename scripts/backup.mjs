import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = path.resolve(process.env.DATABASE_PATH?.trim() || './data/matryo.db');
if (!fs.existsSync(dbPath)) {
  console.error(`[backup] Database not found: ${dbPath}`);
  process.exit(1);
}

const outRoot = path.resolve(process.argv[2] || './backups');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const targetDir = path.join(outRoot, `matryo-backup-${stamp}`);
fs.mkdirSync(targetDir, { recursive: true });

const dbOutPath = path.join(targetDir, 'matryo.db');
const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  const escaped = dbOutPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
} finally {
  db.close();
}

const uploadsSrc = path.join(path.dirname(dbPath), 'uploads');
const uploadsDst = path.join(targetDir, 'uploads');
if (fs.existsSync(uploadsSrc)) {
  fs.cpSync(uploadsSrc, uploadsDst, { recursive: true });
}

console.log(`[backup] Created consistent backup at ${targetDir}`);
