import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { setEntryAssignees } from '../src/lib/server/assignees.js';
import { addAttachment } from '../src/lib/server/attachments.js';
import {
  createEntry,
  deleteEntry,
  duplicateEntry,
  getBoardDetail,
  updateEntry,
} from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { openDatabase } from '../src/lib/server/db.js';
import { exportWorkspace } from '../src/lib/server/export.js';
import { createLabel } from '../src/lib/server/labels.js';
import { setBoardMember } from '../src/lib/server/members.js';
import {
  canReadPublicUpload,
  getPublicBoard,
  getPublicEntry,
  getPublicSiteOrigin,
  openPublicAttachment,
} from '../src/lib/server/public-boards.js';
import {
  getPublicLink,
  listPublicBoards,
  revokePublicLink,
  setPublicLink,
} from '../src/lib/server/public-links.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { registerUpload } from '../src/lib/server/upload-access.js';
import { updateUser } from '../src/lib/server/users.js';
import { setPublicLinkSchema } from '../src/lib/server/schemas.js';
import { addUser, openTestDb, UNDO_V22 } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;
/** Home > Outer > Open > Inner, where Open gets the public link. */
let outer: string;
let open: string;
let inner: string;

const column = (boardId: string, actor = me) => getBoardDetail(db, actor, boardId).columns[0].id;
const add = (boardId: string, title: string, type: 'card' | 'board' | 'collection' = 'card') =>
  createEntry(db, me, column(boardId), { type, title }).id;
const publish = (boardId: string, expiresAt: string | null = null, allowVotes = false) =>
  setPublicLink(db, me, boardId, { expiresAt, allowVotes }).path.split('/').at(-1)!;
const titles = (token: string, boardId?: string) =>
  getPublicBoard(db, token, boardId).columns.flatMap((c) => c.entries.map((e) => e.title));

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
  outer = add(ROOT_BOARD_ID, 'Outer', 'board');
  open = add(outer, 'Open', 'board');
  inner = add(open, 'Inner', 'collection');
  add(outer, 'Outer card');
  add(open, 'Open card');
  add(inner, 'Inner card');
});

describe('public links', () => {
  it('show a board and everything inside it, but nothing around it', () => {
    const token = publish(open);
    expect(token).toMatch(/^[\w-]{32}$/);
    expect(titles(token)).toEqual(['Inner', 'Open card']);
    expect(titles(token, inner)).toEqual(['Inner card']);
    expect(getPublicBoard(db, token).breadcrumbs.map((b) => b.title)).toEqual(['Open']);
    expect(getPublicBoard(db, token, inner).breadcrumbs.map((b) => b.title)).toEqual([
      'Open',
      getBoardDetail(db, me, open).columns[0].title,
      'Inner',
    ]);
    for (const id of [outer, me.rootBoardId, ROOT_BOARD_ID, 'x']) {
      expect(() => titles(token, id), id).toThrow('not found');
    }
    expect(() => titles('x')).toThrow('no longer works');
  });

  it('leave out what is archived inside, including everything in it', () => {
    const token = publish(open);
    const card = add(inner, 'Second');
    updateEntry(db, me, inner, { archived: true });
    expect(titles(token)).toEqual(['Open card']);
    expect(() => titles(token, inner)).toThrow('not found');
    expect(() => getPublicEntry(db, token, card)).toThrow('not found');
    // An archived board itself stays available until its link is revoked
    updateEntry(db, me, open, { archived: true });
    expect(titles(token)).toEqual(['Open card']);
  });

  it('contain only what visitors may know', () => {
    const token = publish(open);
    const label = createLabel(db, me, { name: 'Visible', color: 'red' });
    createLabel(db, me, { name: 'Hidden', color: 'blue' });
    setBoardMember(db, me, open, guest.id, 'editor');
    const id = createEntry(db, me, column(open), {
      type: 'link',
      title: 'A link',
      url: 'https://example.com/page',
    }).id;
    updateEntry(db, me, id, {
      labelIds: [label.id],
      dueDate: '2027-01-31',
      isDone: true,
      isFavorite: true,
    });
    setEntryAssignees(db, me, id, [guest.id]);
    addComment(db, guest, id, 'A comment');

    const board = getPublicBoard(db, token);
    const entry = board.columns[0].entries.find((e) => e.id === id)!;
    // Decide whether visitors may see something new before you add it here
    expect(entry).toEqual({
      id,
      columnId: column(open),
      type: 'link',
      title: 'A link',
      description: '',
      position: 2,
      dueDate: '2027-01-31',
      isDone: true,
      labelIds: [label.id],
      attachmentCount: 0,
      url: 'https://example.com/page',
      previewImage: null,
      siteName: null,
      embedUrl: null,
      siteIconUrl: `/api/public/${token}/entries/${id}/icon`,
      archivedAt: null,
      assignees: [],
      commentCount: 0,
      voteCount: 0,
      myVotes: 0,
      revision: 0,
      createdAt: '',
      updatedAt: '',
    });
    expect(Object.keys(board).toSorted()).toEqual([
      'board',
      'breadcrumbs',
      'columns',
      'labels',
      'voting',
    ]);
    expect(board.labels).toEqual([{ id: label.id, name: 'Visible', color: 'red' }]);
    expect(JSON.stringify([board, getPublicEntry(db, token, id)])).not.toMatch(
      /guest|"me"|comment"|Hidden|Outer/,
    );
    expect(getPublicSiteOrigin(db, token, id)).toBe('https://example.com');
  });

  it('show images of the current text only, at addresses of their own', () => {
    const token = publish(open);
    const [shown, removed, foreign] = ['1', '2', '3'].map(
      (n) => `${n.repeat(8)}-1111-4111-8111-111111111111.png`,
    );
    for (const name of [shown, removed]) registerUpload(db, name, me.id);
    registerUpload(db, foreign, guest.id);
    const image = (name: string) => `![](/api/uploads/${name})`;
    const { id } = createEntry(db, me, column(open), {
      type: 'card',
      title: 'Images',
      description: image(removed),
    });
    updateEntry(db, me, id, { description: `${image(shown)} ${image(foreign)}` });
    db.prepare('INSERT OR IGNORE INTO entry_uploads (entry_id, filename) VALUES (?, ?)').run(
      id,
      removed,
    );

    const address = `/api/public/${token}/uploads/${shown}`;
    expect(getPublicEntry(db, token, id).entry.description).toContain(`](${address})`);
    const card = getPublicBoard(db, token).columns[0].entries.find((e) => e.id === id)!;
    expect(card.summary?.firstImageUrl).toBe(address);
    expect([shown, removed, foreign].map((name) => canReadPublicUpload(db, token, name))).toEqual([
      true,
      false,
      false,
    ]);
    expect(canReadPublicUpload(db, publish(inner), shown)).toBe(false);
  });

  it('offer attached files until they are removed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-public-'));
    try {
      const token = publish(open);
      const attach = async (boardId: string) => {
        const body = new Blob(['hello']).stream();
        const entryId = add(boardId, 'With a file');
        return {
          entryId,
          ...(await addAttachment(db, me, entryId, { name: 'a.txt', body }, dir)),
        };
      };
      const file = await attach(inner);
      const outside = await attach(outer);
      const { attachments } = getPublicEntry(db, token, file.entryId);
      expect(attachments.map((a) => a.name)).toEqual(['a.txt']);
      expect(fs.readFileSync(openPublicAttachment(db, token, file.id, dir).path, 'utf8')).toBe(
        'hello',
      );
      expect(() => openPublicAttachment(db, token, outside.id, dir)).toThrow('not found');
      db.prepare(`UPDATE attachments SET deleted_at = datetime('now')`).run();
      expect(() => openPublicAttachment(db, token, file.id, dir)).toThrow('not found');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keep their address when the last day changes, but not after they were revoked', () => {
    const token = publish(open);
    expect(publish(open, '2999-12-31T22:59:59.000Z')).toBe(token);
    expect(getPublicLink(db, me, open)).toEqual({
      link: {
        path: `/public/${token}`,
        expiresAt: '2999-12-31 22:59:59',
        isExpired: false,
        allowVotes: false,
      },
      via: null,
    });
    revokePublicLink(db, me, open);
    revokePublicLink(db, me, open);
    expect(() => titles(token)).toThrow('no longer works');
    expect(getPublicLink(db, me, open).link).toBeNull();
    expect(publish(open)).not.toBe(token);
  });

  it('stop working on their last day, and while the account is disabled', () => {
    const token = publish(open);
    // The first admin cannot be disabled
    db.exec('UPDATE users SET is_first_admin = 0');
    updateUser(db, me.id, { disabled: true });
    expect(() => titles(token)).toThrow('no longer works');
    updateUser(db, me.id, { disabled: false });
    expect(titles(token)).toHaveLength(2);

    expect(getBoardDetail(db, me, inner).isPublic).toBe(true);
    db.prepare(`UPDATE public_links SET expires_at = datetime('now', '-1 second')`).run();
    expect(() => titles(token)).toThrow('no longer works');
    expect(getPublicLink(db, me, open).link?.isExpired).toBe(true);
    expect(listPublicBoards(db, me)).toEqual([]);
    expect(getBoardDetail(db, me, inner).isPublic).toBe(false);

    expect(setPublicLinkSchema.safeParse({ expiresAt: '2020-01-01T00:00:00Z' }).success).toBe(
      false,
    );
  });

  it('belong to the owner of a board, and never show Home', () => {
    setBoardMember(db, me, open, guest.id, 'editor');
    for (const run of [
      () => setPublicLink(db, guest, open, { expiresAt: null, allowVotes: false }),
      () => getPublicLink(db, guest, open),
      () => revokePublicLink(db, guest, open),
    ]) {
      expect(run).toThrow('Only the owner');
    }
    for (const [person, id] of [
      [me, ROOT_BOARD_ID],
      [me, me.rootBoardId],
      [guest, ROOT_BOARD_ID],
    ] as const) {
      expect(() => setPublicLink(db, person, id, { expiresAt: null, allowVotes: false })).toThrow(
        'Home cannot be shared',
      );
    }
    db.prepare(`INSERT INTO public_links (board_id, token) VALUES (?, 'home')`).run(me.rootBoardId);
    expect(() => titles('home')).toThrow('no longer works');
    expect(() => titles('home', open)).toThrow('no longer works');
    db.prepare(`DELETE FROM public_links`).run();
    expect(() => publish(add(open, 'Card'))).toThrow('not found');

    const token = publish(open);
    const [item] = listPublicBoards(db, me);
    expect(item).toMatchObject({ id: open, title: 'Open', path: `/public/${token}` });
    expect(item.location).toContain('Outer');
    expect(listPublicBoards(db, guest)).toEqual([]);
    // People on the board know that it is public, and the owner also why
    expect(getBoardDetail(db, guest, inner).isPublic).toBe(true);
    expect(getBoardDetail(db, me, outer).isPublic).toBe(false);
    expect(getPublicLink(db, me, inner)).toEqual({ link: null, via: 'Open' });
  });

  it('come back with a board from the trash, but not with copies and exports', () => {
    const token = publish(open);
    const copy = duplicateEntry(db, me, open);
    expect(getPublicLink(db, me, copy.id).link).toBeNull();
    expect(JSON.stringify(exportWorkspace(db, me))).not.toContain(token);

    const trashId = deleteEntry(db, me, outer);
    expect(() => titles(token)).toThrow('no longer works');
    restoreFromTrash(db, me, trashId);
    expect(titles(token)).toEqual(['Inner', 'Open card']);
  });

  it('end when somebody else gets the board, which has to be confirmed', () => {
    const target = createEntry(db, guest, column(ROOT_BOARD_ID, guest), {
      type: 'board',
      title: 'Theirs',
    }).id;
    setBoardMember(db, guest, target, me.id, 'editor');
    const token = publish(open);
    const move = (transferOwnership?: boolean) =>
      updateEntry(db, me, outer, { targetBoardId: target, transferOwnership });
    expect(() => move()).toThrow('Public links stop working');
    expect(titles(token)).toHaveLength(2);
    move(true);
    expect(() => titles(token)).toThrow('no longer works');
    expect(getPublicLink(db, guest, open).link).toBeNull();
  });

  it('are added to databases from before', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-public-'));
    const file = path.join(dir, 'matryo.db');
    try {
      const old = openTestDb(file);
      old.db.exec(`${UNDO_V22}
        DROP TABLE public_links; DROP TABLE visitor_votes;
        ALTER TABLE users DROP COLUMN is_first_admin; PRAGMA user_version = 17;`);
      old.db.close();
      const migrated = openDatabase(file);
      expect(migrated.prepare('SELECT COUNT(*) AS n FROM public_links').get()).toEqual({ n: 0 });
      migrated.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
