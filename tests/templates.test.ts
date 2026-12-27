import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createSession, getSessionUser } from '../src/lib/server/auth.js';
import { createEntry, getBoardDetail } from '../src/lib/server/boards.js';
import { LATEST_SCHEMA_VERSION, openDatabase } from '../src/lib/server/db.js';
import { subscribe } from '../src/lib/server/events.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import {
  createTemplateFromBoard,
  deleteTemplate,
  listTemplates,
  updateTemplate,
} from '../src/lib/server/templates.js';
import { deleteUser, listUsers, updateUser } from '../src/lib/server/users.js';
import type { LiveEvent } from '../src/lib/types.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let guest: Actor;

const save = (actor: Actor, name: string, isShared = false) =>
  createTemplateFromBoard(db, actor, ROOT_BOARD_ID, { name, isShared }).id;
const names = (actor: Actor) => listTemplates(db, actor).map((t) => t.name);

beforeEach(() => {
  ({ db, me } = openTestDb());
  guest = addUser(db, 'guest');
});

describe('templates for everyone', () => {
  it('follow the own ones and say who they are from', () => {
    save(guest, 'For all', true);
    save(guest, 'Private');
    save(me, 'Mine');
    expect(names(me)).toEqual(['Kanban', 'Mine', 'For all']);
    expect(listTemplates(db, me).map((t) => t.owner?.username ?? null)).toEqual([
      null,
      null,
      'guest',
    ]);
    expect(listTemplates(db, guest).every((t) => t.owner === null)).toBe(true);
  });

  it('leave boards alone that were made from them', () => {
    const templateId = save(guest, 'For all', true);
    const { id: columnId } = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0];
    const board = createEntry(db, me, columnId, { type: 'board', title: 'New', templateId });
    updateTemplate(db, guest, templateId, { isShared: false });
    deleteTemplate(db, guest, templateId);
    expect(getBoardDetail(db, me, board.id).columns).toHaveLength(3);
    expect(() =>
      createEntry(db, me, columnId, { type: 'board', title: 'Late', templateId }),
    ).toThrowError('Template not found');
  });

  it('stay when an account is disabled, and go when it is deleted', () => {
    save(guest, 'For all', true);
    expect(listUsers(db).map((u) => u.sharedTemplates)).toEqual([1, 0]);
    updateUser(db, guest.id, { disabled: true });
    expect(names(me)).toContain('For all');
    deleteUser(db, guest.id);
    expect(names(me)).toEqual(['Kanban']);
  });

  it('are exported only by their owner, and are private after an import', () => {
    save(guest, 'For all', true);
    expect(JSON.stringify(exportWorkspace(db, me))).not.toContain('For all');
    importWorkspace(db, guest, exportWorkspace(db, guest));
    expect(names(guest).toSorted()).toEqual(['For all', 'Kanban']);
    expect(names(me)).toEqual(['Kanban']);
  });

  it('show up and disappear on open pages', async () => {
    const { tokenHash } = getSessionUser(db, createSession(db, me.id))!;
    let events: LiveEvent[] = [];
    const stop = subscribe({
      db,
      actor: me,
      sessionHash: tokenHash,
      client: null,
      send: (e) => events.push(e),
      close: () => {},
    });
    const take = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      const taken = events;
      events = [];
      return taken;
    };
    await take();
    const update = { boards: [], sidebar: true, lostAccess: false, details: [] };

    const id = save(guest, 'Template');
    expect(await take()).toEqual([]);
    updateTemplate(db, guest, id, { isShared: true });
    expect(await take()).toEqual([update]);
    updateTemplate(db, guest, id, { isShared: true });
    expect(await take()).toEqual([]);
    importWorkspace(db, guest, exportWorkspace(db, guest));
    expect(await take()).toEqual([update]);
    save(guest, 'Another', true);
    expect(await take()).toEqual([update]);
    deleteUser(db, guest.id);
    expect(await take()).toEqual([update]);
    stop();
  });
});

describe('schema v7', () => {
  it('keeps existing templates private', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matryo-templates-'));
    try {
      const file = path.join(dir, 'matryo.db');
      const old = openTestDb(file).db;
      old.exec(`
        ALTER TABLE templates DROP COLUMN is_shared;
        DROP TABLE entry_votes; DROP TABLE template_contents; DROP TABLE attachments; DROP TABLE entry_versions;
        DROP TRIGGER comments_fts_insert;
        DROP TRIGGER comments_fts_update;
        DROP TRIGGER comments_fts_delete;
        PRAGMA user_version = 6;
      `);
      old.close();
      const migrated = openDatabase(file);
      expect(migrated.prepare('PRAGMA user_version').get()).toEqual({
        user_version: LATEST_SCHEMA_VERSION,
      });
      expect(migrated.prepare('SELECT name, is_shared FROM templates').all()).toEqual([
        { name: 'Kanban', is_shared: 0 },
      ]);
      migrated.close();
      expect(fs.readdirSync(dir).some((name) => name.includes('.bak-v6-'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
