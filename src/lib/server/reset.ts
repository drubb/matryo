import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { LAST_RESET_KEY } from '../../../scripts/create-backup.mjs';
import type { SessionUser } from './auth.js';
import { findBackups, prepareSafetyBackup } from './backups.js';
import { listDataFiles, removeDataFiles, removeFile } from './data-files.js';
import { compactDatabase, emptyTables, withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { closeStreams, notifyEveryone } from './events.js';
import { withoutJobs } from './jobs.js';
import { localeOf, withLocale } from './locale.js';
import { getTrelloApiKey, setTrelloApiKey } from './trello.js';
import { addStarterTemplate, createHome } from './workspace.js';

/**
 * Deletes the boards and files of all accounts, and on request also other accounts, tokens, and
 * backups. The account of the first admin always stays. So do the database file and its connection,
 * since running jobs hold on to them.
 */

export interface ResetOptions {
  /** Has no effect together with `deleteBackups`, which is the opposite. */
  saveBackup: boolean;
  /** All accounts but the one of the first admin, and open invites. */
  deleteUsers: boolean;
  /** API tokens of all accounts, which includes calendar feeds, and the API key for Trello. */
  deleteTokens: boolean;
  deleteBackups: boolean;
}

/** Everything else is emptied, so that new tables need a decision only if they have to stay. */
const ACCOUNT_TABLES = new Set([
  'users',
  'sessions',
  'user_settings',
  'api_tokens',
  'push_devices',
  'account_links',
  'app_meta',
]);

/** What a reset would delete, for the question before it. */
export function countResetData(db: DatabaseSync) {
  const count = (sql: string) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get() as { n: number }).n;
  return {
    entries: count('entries WHERE column_id IS NOT NULL'),
    otherUsers: count('users WHERE is_first_admin = 0'),
    invites: count(`account_links WHERE kind = 'invite' AND expires_at > datetime('now')`),
    tokens: count('api_tokens'),
    hasTrelloKey: getTrelloApiKey(db) !== null,
    backups: findBackups(db).backups.length,
  };
}

function clearDatabase(db: DatabaseSync, adminId: number, options: ResetOptions): void {
  withTransaction(db, () => {
    // Accounts have no Home for a moment. This ends with the transaction.
    db.exec('PRAGMA defer_foreign_keys = ON;');
    emptyTables(db, ACCOUNT_TABLES);
    if (options.deleteUsers) {
      db.prepare('DELETE FROM users WHERE id != ?').run(adminId);
      db.exec('DELETE FROM account_links;');
    }
    if (options.deleteTokens) {
      db.exec('DELETE FROM api_tokens;');
      setTrelloApiKey(db, null);
    }

    // Tells a backup in another process that it is missing files
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    ).run(LAST_RESET_KEY, crypto.randomUUID());

    const users = db.prepare('SELECT id, root_board_id FROM users').all() as Array<{
      id: number;
      root_board_id: string;
    }>;
    const setHome = db.prepare('UPDATE users SET root_board_id = ? WHERE id = ?');
    for (const { id, root_board_id } of users) {
      withLocale(localeOf(db, { id, rootBoardId: root_board_id }), () => {
        setHome.run(createHome(db), id);
        addStarterTemplate(db, id);
      });
    }
    notifyEveryone(db);
  });
}

/** Returns false if there may still be backups. */
async function deleteAllBackups(db: DatabaseSync): Promise<boolean> {
  // `scripts/backup.mjs` can be writing one right now, which gets another name when it is complete.
  // So this looks for what is left, and tries again once.
  for (let i = 0; i < 2; i++) {
    for (const backup of findBackups(db).backups) await removeFile(backup.path);
  }
  const { backups, isComplete } = findBackups(db);
  return isComplete && backups.length === 0;
}

/** `isComplete` is false if something could not be removed from the disk. */
export async function resetInstance(
  db: DatabaseSync,
  admin: SessionUser,
  options: ResetOptions,
): Promise<{ isComplete: boolean; backup: string | null }> {
  if (!admin.isFirstAdmin) throw new DomainError(403, m.only_the_first_admin_can_do_that());
  // Cleanups and conversions could move old files or write them again
  return withoutJobs(() => runReset(db, admin, options));
}

async function runReset(
  db: DatabaseSync,
  admin: SessionUser,
  options: ResetOptions,
): Promise<{ isComplete: boolean; backup: string | null }> {
  const savesBackup = options.saveBackup && !options.deleteBackups;
  const finishBackup = savesBackup ? (await prepareSafetyBackup(db, 'reset')).finish : null;

  // No `await` from here until the database is empty, or changes in between would be lost
  const backup = finishBackup?.() ?? null;
  // Files added from now on are never among these
  const files = listDataFiles();
  clearDatabase(db, admin.id, options);

  // Open pages connect again and find out that they have missed something
  closeStreams();
  console.log('[matryo] The first admin has reset this instance. All boards were deleted.');

  let isComplete = true;
  try {
    compactDatabase(db);
  } catch (err) {
    isComplete = false;
    console.error('[matryo] Could not remove the deleted data from the database file:', err);
  }
  if (!(await removeDataFiles(files))) isComplete = false;
  if (options.deleteBackups && !(await deleteAllBackups(db))) isComplete = false;
  return { isComplete, backup };
}
