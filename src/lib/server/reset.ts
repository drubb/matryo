import { m } from '#lib/paraglide/messages.js';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createBackup } from '../../../scripts/create-backup.mjs';
import type { SessionUser } from './auth.js';
import { compactDatabase, PRE_IMPORT_BACKUP_RE, withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { closeStreams, notifyEveryone } from './events.js';
import { localeOf, withLocale } from './locale.js';
import { getBackupDir } from './scheduled-backups.js';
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

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((item) => !item.isDirectory())
    .map((item) => path.join(item.parentPath, item.name));
}

/** Lists only what Matryo has named itself, since the folders can hold other files as well. */
function listBackups(db: DatabaseSync): string[] {
  const dataDir = path.dirname(getUploadsDir());
  const dbName = path.basename(db.location() ?? 'matryo.db');
  const find = (dir: string, matches: (name: string) => boolean) =>
    fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter(matches)
          .map((name) => path.join(dir, name))
      : [];
  const inBackups = (name: string) => BACKUP_RE.test(name) || PRE_IMPORT_BACKUP_RE.test(name);
  return [
    ...find(
      dataDir,
      (name) => name.startsWith(dbName) && MIGRATION_BACKUP_RE.test(name.slice(dbName.length)),
    ),
    // Copies from before an import are always here, whatever BACKUP_DIR says
    ...new Set([
      ...find(path.join(dataDir, 'backups'), inBackups),
      ...find(getBackupDir(), inBackups),
    ]),
  ];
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
    backups: listBackups(db).length,
  };
}

/** Saves a backup that no later one replaces. Returns the name of its folder. */
async function backupBeforeReset(db: DatabaseSync): Promise<string> {
  try {
    const dbPath = db.location();
    if (!dbPath) throw new Error('The database has no file');
    const target = await createBackup({
      dbPath,
      outRoot: getBackupDir(),
      prefix: 'matryo-before-reset-',
    });
    console.log(`[matryo] Saved a backup to ${target}`);
    return path.basename(target);
  } catch (err) {
    console.error('[matryo] Could not save a backup, so the reset was cancelled:', err);
    throw new DomainError(500, m.the_backup_failed_so_nothing_was_deleted());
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
    for (const { name } of tables) {
      if (!ACCOUNT_TABLES.has(name)) db.exec(`DELETE FROM "${name}"`);
    }
    if (options.deleteUsers) {
      db.prepare('DELETE FROM users WHERE id != ?').run(adminId);
      db.exec('DELETE FROM account_links;');
    }
    if (options.deleteTokens) {
      db.exec('DELETE FROM api_tokens;');
      setTrelloApiKey(db, null);
    }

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

/** Returns false if something could not be removed from the disk. The log has the details then. */
export async function resetInstance(
  db: DatabaseSync,
  admin: SessionUser,
  options: ResetOptions,
): Promise<{ isComplete: boolean; backup: string | null }> {
  requireFirstAdmin(admin);
  const backup = options.saveBackup && !options.deleteBackups ? await backupBeforeReset(db) : null;
  // Listed before anything is deleted, so that files added from now on are never among them
  const files = [getUploadsDir(), getSiteIconsDir(), getThumbnailsDir()].flatMap(listFiles);
  if (options.deleteBackups) files.push(...listBackups(db));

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
    try {
      await fs.promises.rm(file, { recursive: true, force: true });
    } catch (err) {
      isComplete = false;
      console.error(`[matryo] Could not delete ${file}:`, err);
    }
  }
  return { isComplete, backup };
}
