import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isUploadFolder, LAST_RESET_KEY, prepareBackup } from '../../../scripts/create-backup.mjs';
import type { SessionUser } from './auth.js';
import { compactDatabase, PRE_IMPORT_BACKUP_RE, withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { closeStreams, notifyEveryone } from './events.js';
import { withoutJobs } from './jobs.js';
import { localeOf, withLocale } from './locale.js';
import { getBackupDir, getDatabasePath } from './scheduled-backups.js';
import { getSiteIconsDir } from './site-icons.js';
import { getThumbnailsDir } from './thumbnails.js';
import { getTrelloApiKey, setTrelloApiKey } from './trello.js';
import { getUploadsDir } from './uploads.js';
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

/** Backups made by the server or by `scripts/backup.mjs`. */
const BACKUP_RE = /^matryo-(?:scheduled|backup|before-reset)-[\dTZ-]+(?:\.partial)?$/;
const MIGRATION_BACKUP_RE = /^\.bak-v\d+-[\dTZ-]+$/;

export function requireFirstAdmin(user: SessionUser): void {
  if (!user.isFirstAdmin) throw new DomainError(403, m.only_the_first_admin_can_reset_matryo());
}

/** A folder can be a link to another disk. Its files are listed then, but not the link. */
function listFilesIn(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const file = path.join(dir, item.name);
    return isUploadFolder(item) ? listFilesIn(file) : [file];
  });
}

const listFiles = () =>
  [getUploadsDir(), getSiteIconsDir(), getThumbnailsDir()].flatMap(listFilesIn);

/** The part of a name that stays the same in the trash and for thumbnails. */
const fileIdOf = (file: string) =>
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(path.basename(file))?.[0];

/**
 * Lists only what Matryo has named itself, since the folders can hold other files as well. Folders
 * that cannot be read are left out, and `isComplete` is false then.
 */
function listBackups(db: DatabaseSync): { paths: string[]; isComplete: boolean } {
  const dbPath = getDatabasePath();
  const dataDir = path.dirname(dbPath);
  const dbName = path.basename(dbPath);
  let isComplete = true;
  const find = (dir: string, matches: (name: string) => boolean) => {
    try {
      return fs
        .readdirSync(dir)
        .filter(matches)
        .map((name) => path.join(dir, name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        isComplete = false;
        console.error(`[matryo] Could not look for backups in ${dir}:`, err);
      }
      return [];
    }
  };
  const inBackups = (name: string) => BACKUP_RE.test(name) || PRE_IMPORT_BACKUP_RE.test(name);
  const folders = new Set([
    path.join(dataDir, 'backups'),
    // Copies from before an import are next to the file itself, which can be somewhere else
    path.join(path.dirname(db.location() ?? dbPath), 'backups'),
    getBackupDir(),
  ]);
  const paths = [
    ...find(
      dataDir,
      (name) => name.startsWith(dbName) && MIGRATION_BACKUP_RE.test(name.slice(dbName.length)),
    ),
    ...[...folders].flatMap((dir) => find(dir, inBackups)),
  ];
  return { paths, isComplete };
}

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
    backups: listBackups(db).paths.length,
  };
}

function backupFailed(err: unknown): DomainError {
  console.error('[matryo] Could not save a backup, so the reset was cancelled:', err);
  return new DomainError(500, m.the_backup_failed_so_nothing_was_deleted());
}

/**
 * Prepares a backup that no later one replaces. People can go on working in the meantime. The
 * returned function completes it, right before everything is deleted, and returns the name of its
 * folder.
 */
async function prepareBackupBeforeReset(db: DatabaseSync): Promise<() => string> {
  try {
    if (!db.location()) throw new Error('The database has no file');
    const { finish } = await prepareBackup({
      dbPath: getDatabasePath(),
      outRoot: getBackupDir(),
      prefix: 'matryo-before-reset-',
    });
    return () => {
      try {
        const target = finish();
        console.log(`[matryo] Saved a backup to ${target}`);
        return path.basename(target);
      } catch (err) {
        throw backupFailed(err);
      }
    };
  } catch (err) {
    throw backupFailed(err);
  }
}

function clearDatabase(db: DatabaseSync, adminId: number, options: ResetOptions): void {
  const tables = db
    .prepare(
      // Without its documents, the triggers of the search index have nothing to do for each entry
      `SELECT name FROM pragma_table_list
       WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
       ORDER BY name != 'entry_search_docs'`,
    )
    .all() as Array<{ name: string }>;
  withTransaction(db, () => {
    // Accounts have no Home for a moment. This ends with the transaction.
    db.exec('PRAGMA defer_foreign_keys = ON;');
    // Removing the words of each entry on its own would block the server for seconds. Rebuilding the
    // empty index removes them all at once.
    db.exec(`INSERT INTO entries_fts (entries_fts, rank) VALUES ('secure-delete', 0);`);
    for (const { name } of tables) {
      if (!ACCOUNT_TABLES.has(name)) db.exec(`DELETE FROM "${name}"`);
    }
    db.exec(`
      INSERT INTO entries_fts (entries_fts) VALUES ('rebuild');
      INSERT INTO entries_fts (entries_fts, rank) VALUES ('secure-delete', 1);`);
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

/** Returns false if it could not be removed. The log has the details then. */
async function remove(file: string): Promise<boolean> {
  try {
    await fs.promises.rm(file, { recursive: true, force: true });
    return true;
  } catch (err) {
    console.error(`[matryo] Could not delete ${file}:`, err);
    return false;
  }
}

/** Returns false if there may still be backups. */
async function deleteAllBackups(db: DatabaseSync): Promise<boolean> {
  // `scripts/backup.mjs` can be writing one right now, which gets another name when it is complete.
  // So this looks for what is left, and tries again once.
  for (let i = 0; i < 2; i++) {
    for (const file of listBackups(db).paths) await remove(file);
  }
  const { paths, isComplete } = listBackups(db);
  return isComplete && paths.length === 0;
}

let isResetting = false;

/** `isComplete` is false if something could not be removed from the disk. */
export async function resetInstance(
  db: DatabaseSync,
  admin: SessionUser,
  options: ResetOptions,
): Promise<{ isComplete: boolean; backup: string | null }> {
  requireFirstAdmin(admin);
  // A proxy can end the request during a long backup. Trying again must not start a second reset,
  // which would delete what people have added after the first one.
  if (isResetting) throw new DomainError(409, m.a_reset_is_already_running());
  isResetting = true;
  try {
    // Cleanups and conversions could move old files or write them again
    return await withoutJobs(() => runReset(db, admin, options));
  } finally {
    isResetting = false;
  }
}

async function runReset(
  db: DatabaseSync,
  admin: SessionUser,
  options: ResetOptions,
): Promise<{ isComplete: boolean; backup: string | null }> {
  const savesBackup = options.saveBackup && !options.deleteBackups;
  const finishBackup = savesBackup ? await prepareBackupBeforeReset(db) : null;

  // No `await` from here until the database is empty, or changes in between would be lost
  const backup = finishBackup?.() ?? null;
  // Files added from now on are never among these
  const files = listFiles();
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
  for (const file of files) {
    if (!(await remove(file))) isComplete = false;
  }
  // Requests that were still running can have stored a thumbnail of an old image since
  const oldIds = new Set(files.map(fileIdOf));
  oldIds.delete(undefined);
  for (const file of listFiles()) {
    if (oldIds.has(fileIdOf(file)) && !(await remove(file))) isComplete = false;
  }
  if (options.deleteBackups && !(await deleteAllBackups(db))) isComplete = false;
  return { isComplete, backup };
}
