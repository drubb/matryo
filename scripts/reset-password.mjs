import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Prints a link to choose a new password, for example when the only admin is locked out.
// Creates the same kind of link as createResetLink() in src/lib/server/links.ts.

const username = process.argv[2]?.trim();
if (!username) {
  console.error('Usage: node scripts/reset-password.mjs <username>');
  process.exit(1);
}
const dbPath = path.resolve(process.env.DATABASE_PATH?.trim() || './data/matryo.db');
if (!fs.existsSync(dbPath)) {
  console.error(`[reset-password] Database not found: ${dbPath}`);
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
try {
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (db.prepare('PRAGMA user_version').get().user_version < 4) {
    throw new Error('Start this version of Matryo once first, so that it updates the database.');
  }
  const user = db
    .prepare('SELECT id, username, disabled_at FROM users WHERE username_key = ?')
    .get(username.normalize('NFKC').toLowerCase());
  if (!user) {
    const names = db.prepare('SELECT username FROM users ORDER BY username_key').all();
    throw new Error(
      `No account named "${username}". Accounts: ${names.map((u) => u.username).join(', ')}`,
    );
  }

  const token = crypto.randomBytes(32).toString('base64url');
  db.exec('BEGIN IMMEDIATE');
  db.prepare('DELETE FROM account_links WHERE user_id = ?').run(user.id);
  db.prepare(
    `INSERT INTO account_links (id, token_hash, kind, user_id, expires_at)
     VALUES (?, ?, 'reset', ?, datetime('now', '+24 hours'))`,
  ).run(
    crypto.randomUUID(),
    crypto.createHash('sha256').update(`link:${token}`).digest('hex'),
    user.id,
  );
  db.exec('COMMIT');

  const origin = process.env.ORIGIN?.trim().replace(/\/+$/, '') || 'http://localhost:3000';
  console.log(`Password reset link for ${user.username} (works once, for 24 hours):`);
  console.log(`${origin}/reset/${token}`);
  if (user.disabled_at) console.log('This account is disabled. An admin has to enable it again.');
} catch (err) {
  console.error(`[reset-password] ${err.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}
