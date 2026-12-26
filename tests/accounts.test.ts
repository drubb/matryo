import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canAccess, ROOT_BOARD_ID } from '../src/lib/server/access.js';
import {
  authenticateUser,
  createSession,
  generateApiToken,
  getSessionUser,
  getUserByApiToken,
  startLoginAttempt,
  updateUserAccount,
} from '../src/lib/server/auth.js';
import {
  createEntry,
  getBoardDetail,
  getEntry,
  listFavorites,
  searchEntries,
  updateEntry,
} from '../src/lib/server/boards.js';
import { openDatabase } from '../src/lib/server/db.js';
import { listLabels } from '../src/lib/server/labels.js';
import {
  createInvite,
  createResetLink,
  deleteInvite,
  listInvites,
} from '../src/lib/server/links.js';
import { getPublicSettings } from '../src/lib/server/settings.js';
import { listTrash, restoreFromTrash } from '../src/lib/server/trash.js';
import { canReadUpload } from '../src/lib/server/upload-access.js';
import {
  acceptInvite,
  deleteUser,
  listUsers,
  resetPassword,
  updateUser,
} from '../src/lib/server/users.js';
import { acceptInviteSchema } from '../src/lib/types.js';
import { actorOf, addUser, openTestDb } from './helpers.js';

const PASSWORD = 'a-long-password';
const person = (token: string, username: string) => ({
  token,
  username,
  displayName: '',
  password: PASSWORD,
});

describe('accounts', () => {
  it('creates accounts from invites that work once', async () => {
    const { db } = openTestDb();
    const { token } = createInvite(db, { role: 'user', note: 'Alex' });
    expect(listInvites(db)).toMatchObject([{ note: 'Alex', role: 'user' }]);
    expect(JSON.stringify(db.prepare('SELECT * FROM account_links').all())).not.toContain(token);

    const session = await acceptInvite(db, person(token, 'Jörg'));
    expect(getSessionUser(db, session)?.user).toMatchObject({ username: 'Jörg', role: 'user' });
    expect(listInvites(db)).toEqual([]);
    await expect(acceptInvite(db, person(token, 'again'))).rejects.toThrow(
      /expired or was already/,
    );

    // Names are unique regardless of case, also beyond ASCII. The invite can be tried again.
    const second = createInvite(db, { role: 'user', note: '' }).token;
    await expect(acceptInvite(db, person(second, 'JÖRG'))).rejects.toThrow(/already taken/);
    await acceptInvite(db, person(second, 'jana'));
    expect(await authenticateUser(db, ' jörg ', PASSWORD)).toMatchObject({ username: 'Jörg' });
    await expect(updateUserAccount(db, 2, PASSWORD, { username: 'Jana' })).rejects.toThrow(
      /already taken/,
    );
    expect(acceptInviteSchema.safeParse(person('t', 'jana\u200b')).success).toBe(false);
  });

  it('uses an invite only once even for simultaneous requests', async () => {
    const { db } = openTestDb();
    const { token } = createInvite(db, { role: 'user', note: '' });
    const results = await Promise.allSettled([
      acceptInvite(db, person(token, 'one')),
      acceptInvite(db, person(token, 'two')),
    ]);
    expect(results.map((r) => r.status).toSorted()).toEqual(['fulfilled', 'rejected']);
    expect(listUsers(db)).toHaveLength(2);
  });

  it('refuses expired and cancelled links, and links of the other kind', async () => {
    const { db, me } = openTestDb();
    const cancelled = createInvite(db, { role: 'user', note: '' });
    deleteInvite(db, listInvites(db)[0].id);
    await expect(acceptInvite(db, person(cancelled.token, 'x1'))).rejects.toThrow(/expired/);
    const expired = createInvite(db, { role: 'user', note: '' });
    db.exec(`UPDATE account_links SET expires_at = datetime('now', '-1 second')`);
    await expect(acceptInvite(db, person(expired.token, 'x2'))).rejects.toThrow(/expired/);
    const reset = createResetLink(db, me.id);
    await expect(acceptInvite(db, person(reset.token, 'x3'))).rejects.toThrow(/expired/);
  });

  it('resets passwords with the newest link and signs out everywhere', async () => {
    const { db, me } = openTestDb();
    const session = createSession(db, me.id);
    const api = generateApiToken(db, me.id).token;
    const old = createResetLink(db, me.id);
    const link = createResetLink(db, me.id);
    await expect(resetPassword(db, { token: old.token, password: PASSWORD })).rejects.toThrow();
    await resetPassword(db, { token: link.token, password: PASSWORD });
    expect(getSessionUser(db, session)).toBeNull();
    expect(getUserByApiToken(db, api)).toBeNull();
    expect(await authenticateUser(db, 'me', PASSWORD)).toMatchObject({ id: me.id });
  });

  it('locks out disabled accounts, and always keeps an active admin', async () => {
    const { db, me } = openTestDb();
    for (const change of [{ disabled: true }, { role: 'user' as const }]) {
      expect(() => updateUser(db, me.id, change)).toThrow(/active admin/);
    }
    expect(() => deleteUser(db, me.id)).toThrow(/active admin/);

    const { token } = createInvite(db, { role: 'admin', note: '' });
    const session = await acceptInvite(db, person(token, 'second'));
    const id = getSessionUser(db, session)!.user.id;
    const api = generateApiToken(db, id).token;
    updateUser(db, id, { disabled: true });
    expect(getSessionUser(db, session)).toBeNull();
    expect(getUserByApiToken(db, api)).toBeNull();
    expect(await authenticateUser(db, 'second', PASSWORD)).toBeNull();
    // A disabled admin does not count
    expect(() => deleteUser(db, me.id)).toThrow(/active admin/);
    updateUser(db, id, { disabled: false });
    expect(await authenticateUser(db, 'second', PASSWORD)).toMatchObject({ id });
  });

  it('deletes an account with everything in it and nothing else', () => {
    const { db, me } = openTestDb();
    const other = addUser(db, 'other');
    for (const actor of [me, other]) {
      const column = getBoardDetail(db, actor, ROOT_BOARD_ID).columns[0].id;
      createEntry(db, actor, column, { type: 'board', title: 'Findme' });
    }
    deleteUser(db, other.id);
    expect(searchEntries(db, me, 'findme')).toHaveLength(1);
    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect([count('entries'), count('columns'), count('templates')]).toEqual([2, 6, 1]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // IDs are not reused, so nothing left behind could go to somebody else
    expect(addUser(db, 'new').id).toBe(other.id + 1);
  });

  it('does not let a successful login pay for guesses at other accounts', () => {
    const ip = '192.0.2.1';
    for (let i = 0; i < 10; i++) {
      expect(startLoginAttempt(ip, 'victim')).not.toBeNull();
      startLoginAttempt(ip, 'attacker')!.succeed();
    }
    expect(startLoginAttempt(ip, 'VICTIM')).toBeNull();
    expect(startLoginAttempt(ip, 'attacker')).not.toBeNull();
    expect(startLoginAttempt('192.0.2.2', 'victim')).not.toBeNull();
    for (let i = 0; i < 60; i++) startLoginAttempt(ip, `name-${i}`);
    expect(startLoginAttempt(ip, 'attacker')).toBeNull();
  });
});

describe('board memberships (not reachable through the app yet)', () => {
  it('grants inherited access, keeps favorites personal, and hides everything above', () => {
    const { db, me } = openTestDb();
    const guest = addUser(db, 'guest');
    const home = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
    const outer = createEntry(db, me, home, { type: 'board', title: 'Outer' });
    const outerColumn = getBoardDetail(db, me, outer.id).columns[0].id;
    const shared = createEntry(db, me, outerColumn, { type: 'board', title: 'Shared' });
    const inner = getBoardDetail(db, me, shared.id).columns[0].id;
    const card = createEntry(db, me, inner, { type: 'card', title: 'Findme' });
    createEntry(db, me, outerColumn, { type: 'card', title: 'Findme too' });
    const member = db.prepare(
      'INSERT OR REPLACE INTO board_members (board_id, user_id, role) VALUES (?, ?, ?)',
    );
    member.run(shared.id, guest.id, 'viewer');

    expect(getEntry(db, guest, card.id).title).toBe('Findme');
    expect(() => getEntry(db, guest, outer.id)).toThrow(/not found/);
    expect(() => updateEntry(db, guest, card.id, { title: 'x' })).toThrow(/only view/);
    expect(getBoardDetail(db, guest, shared.id).breadcrumbs.map((b) => b.title)).toEqual([
      'Shared',
    ]);
    expect(searchEntries(db, guest, 'findme').map((r) => r.location)).toEqual(['Shared › To Do']);

    member.run(shared.id, guest.id, 'editor');
    updateEntry(db, guest, card.id, { title: 'Changed', isFavorite: true });
    expect(listFavorites(db, guest)).toHaveLength(1);
    expect(listFavorites(db, me)).toEqual([]);
    const guestColumn = getBoardDetail(db, guest, ROOT_BOARD_ID).columns[0].id;
    expect(() => updateEntry(db, guest, card.id, { columnId: guestColumn })).toThrow(
      /another user/,
    );

    db.exec('DELETE FROM board_members');
    expect(canAccess(db, guest, card.id, 'viewer')).toBe(false);
    expect(listFavorites(db, guest)).toEqual([]);
  });
});

describe('migration from schema v3', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-v3-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const image = '77777777-7777-7777-7777-777777777777.png';
  const trashedImage = '88888888-8888-8888-8888-888888888888.png';

  function createV3(file: string, withUser: boolean) {
    const db = new DatabaseSync(file);
    db.exec(fs.readFileSync(new URL('./fixtures/schema-v3.sql', import.meta.url), 'utf8'));
    const payload = {
      rootId: 'gone',
      entries: [
        {
          id: 'gone',
          column_id: 'c1',
          type: 'card',
          title: 'Gone',
          description: `![](/api/uploads/${trashedImage})`,
          position: 0,
          is_favorite: 1,
          revision: 1,
          archived_at: null,
        },
      ],
      columns: [],
      entryLabels: [{ entry_id: 'gone', label_id: 'l1' }],
    };
    db.exec(`
      ${withUser ? "INSERT INTO users (id, username, password_hash) VALUES (1, 'Me', 'x');" : ''}
      INSERT INTO entries (id, type, title, is_favorite) VALUES ('root', 'board', 'Home', 1);
      INSERT INTO columns (id, board_id, title, is_favorite) VALUES ('c1', 'root', 'To Do', 1);
      INSERT INTO entries (id, column_id, type, title, description, is_favorite, revision)
        VALUES ('e1', 'c1', 'card', 'Findme', '![](/api/uploads/${image})', 1, 4);
      INSERT INTO labels (id, name, color) VALUES ('l1', 'Urgent', 'red');
      INSERT INTO entry_labels VALUES ('e1', 'l1');
      INSERT INTO app_meta VALUES ('font_size', 'small'), ('api_token_hash', '${'a'.repeat(64)}'),
        ('api_token_created_at', '2026-01-01T00:00:00.000Z');
    `);
    db.prepare(
      `INSERT INTO trash (id, kind, type, title, origin_board_id, origin_column_id, payload_json)
       VALUES ('t1', 'entry', 'card', 'Gone', 'root', 'c1', ?)`,
    ).run(JSON.stringify(payload));
    db.close();
  }

  it('hands everything to the existing user, who becomes admin', () => {
    const file = path.join(dir, 'matryo.db');
    createV3(file, true);
    const db = openDatabase(file);
    const me = actorOf(db);
    expect(listUsers(db)).toMatchObject([{ id: 1, username: 'Me', role: 'admin' }]);
    expect(getBoardDetail(db, me, 'root').columns.map((c) => c.title)).toEqual(['To Do']);
    expect(getEntry(db, me, 'e1')).toMatchObject({ revision: 4, labelIds: ['l1'] });
    expect(listFavorites(db, me).map((f) => f.id)).toEqual(['root', 'c1', 'e1']);
    expect(searchEntries(db, me, 'findme')).toHaveLength(1);
    expect(getPublicSettings(db, me).fontSize).toBe('small');
    expect(db.prepare('SELECT user_id FROM api_tokens').get()).toEqual({ user_id: 1 });
    expect(canReadUpload(db, me, image)).toBe(true);

    expect(restoreFromTrash(db, me, 't1')).toMatchObject({ boardId: 'root' });
    expect(getEntry(db, me, 'gone')).toMatchObject({ isFavorite: true, labelIds: ['l1'] });
    expect(canReadUpload(db, me, trashedImage)).toBe(true);
    expect(fs.readdirSync(dir).some((name) => name.includes('.bak-v3-'))).toBe(true);
    db.close();

    // Opening it again changes nothing
    const again = openDatabase(file);
    expect(actorOf(again)).toEqual(me);
    again.close();
  });

  it('gives boards without an account to the first one that is created', () => {
    const file = path.join(dir, 'matryo.db');
    createV3(file, false);
    const db = openDatabase(file);
    const first = addUser(db, 'first', 'admin');
    expect(getEntry(db, first, 'e1').title).toBe('Findme');
    expect(listLabels(db, first)).toHaveLength(1);
    expect(listTrash(db, first)).toHaveLength(1);
    const second = addUser(db, 'second');
    expect(searchEntries(db, second, 'findme')).toEqual([]);
    expect(listLabels(db, second)).toEqual([]);
    db.close();
  });
});
