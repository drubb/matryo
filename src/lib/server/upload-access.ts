import type { DatabaseSync } from 'node:sqlite';
import { canAccess, type Actor } from './access.js';
import { uploadNamesIn } from './upload-refs.js';

/** Records who added a file. Files that are already known keep their uploader. */
export function registerUpload(db: DatabaseSync, filename: string, userId: number | null): void {
  db.prepare('INSERT OR IGNORE INTO uploads (filename, user_id) VALUES (?, ?)').run(
    filename.toLowerCase(),
    userId,
  );
}

export function linkUpload(db: DatabaseSync, entryId: string, filename: string): void {
  db.prepare('INSERT OR IGNORE INTO entry_uploads (entry_id, filename) VALUES (?, ?)').run(
    entryId,
    filename.toLowerCase(),
  );
}

/** A file can be read by its uploader and by everyone who can see an entry that uses it. */
export function canReadUpload(db: DatabaseSync, actor: Actor, filename: string): boolean {
  const name = filename.toLowerCase();
  const upload = db.prepare('SELECT user_id FROM uploads WHERE filename = ?').get(name) as
    { user_id: number | null } | undefined;
  if (!upload) return false;
  if (upload.user_id === actor.id) return true;
  const links = db
    .prepare('SELECT entry_id FROM entry_uploads WHERE filename = ?')
    .all(name) as Array<{ entry_id: string }>;
  return links.some((l) => canAccess(db, actor, l.entry_id, 'viewer'));
}

/**
 * Updates which files an entry uses, based on its text and on earlier versions of it. A file is only linked if the user can
 * read it already. Otherwise, writing down a file's address would unlock it.
 */
export function syncEntryUploads(
  db: DatabaseSync,
  actor: Actor,
  entryId: string,
  trusted: ReadonlySet<string> = new Set(),
): void {
  const entry = db
    .prepare('SELECT description, preview_image FROM entries WHERE id = ?')
    .get(entryId) as { description: string; preview_image: string | null };
  const wanted = uploadNamesIn(entry.description, entry.preview_image);
  const versions = db
    .prepare(
      `SELECT description FROM entry_versions
       WHERE entry_id = ? AND description LIKE '%/api/uploads/%'`,
    )
    .all(entryId) as Array<{ description: string }>;
  const earlier = uploadNamesIn(...versions.map((v) => v.description));
  const linked = new Set(
    (
      db.prepare('SELECT filename FROM entry_uploads WHERE entry_id = ?').all(entryId) as Array<{
        filename: string;
      }>
    ).map((r) => r.filename),
  );
  const known = db.prepare('SELECT 1 AS hit FROM uploads WHERE filename = ?');
  for (const name of wanted) {
    if (linked.has(name)) continue;
    if ((trusted.has(name) && known.get(name)) || canReadUpload(db, actor, name)) {
      linkUpload(db, entryId, name);
    }
  }
  // Earlier versions keep what they have, but never unlock another file.
  for (const name of earlier) {
    if (trusted.has(name) && known.get(name)) linkUpload(db, entryId, name);
  }
  const unlink = db.prepare('DELETE FROM entry_uploads WHERE entry_id = ? AND filename = ?');
  for (const name of linked) if (!wanted.has(name) && !earlier.has(name)) unlink.run(entryId, name);
}
