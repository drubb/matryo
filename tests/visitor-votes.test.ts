import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  createEntry,
  deleteEntry,
  getBoardDetail,
  getEntry,
  updateEntry,
} from '../src/lib/server/boards.js';
import {
  MAX_PUBLIC_STREAMS_PER_ADDRESS,
  openPublicEventStream,
  publicVersion,
} from '../src/lib/server/events.js';
import { updateLabel, createLabel } from '../src/lib/server/labels.js';
import { setBoardMember } from '../src/lib/server/members.js';
import { getPublicBoard } from '../src/lib/server/public-boards.js';
import { revokePublicLink, setPublicLink } from '../src/lib/server/public-links.js';
import { createRateLimit } from '../src/lib/server/rate-limit.js';
import { restoreFromTrash } from '../src/lib/server/trash.js';
import { updateUser } from '../src/lib/server/users.js';
import {
  adoptVisitorVotes,
  MAX_VISITORS_PER_BOARD,
  setPublicVotes,
  type PublicVoter,
} from '../src/lib/server/visitor-votes.js';
import { listVoters, removeAllVotes, setVotes, updateVoting } from '../src/lib/server/votes.js';
import { addUser, openTestDb } from './helpers.js';

let db: DatabaseSync;
let me: Actor;
let member: Actor;
let board: string;
let card: string;
let second: string;
let token: string;

const add = (boardId: string, type: 'card' | 'board' | 'collection', title: string) =>
  createEntry(db, me, getBoardDetail(db, me, boardId).columns[0].id, { type, title }).id;
const publish = (allowVotes: boolean, boardId = board) =>
  setPublicLink(db, me, boardId, { expiresAt: null, allowVotes }).path.split('/').at(-1)!;
const allow = (limit: number | null = null, stackable = false, boardId = board) =>
  updateVoting(db, me, boardId, { enabled: true, limit, stackable });
const visitor = (name: string): PublicVoter => ({ visitorId: name });
const vote = (voter: PublicVoter, entryId = card, count = 1) =>
  setPublicVotes(db, token, entryId, count, voter, 'test');
const shown = (voter: PublicVoter = {}, entryId = card) => {
  const { columns } = getPublicBoard(db, token, undefined, voter);
  const entry = columns.flatMap((c) => c.entries).find((e) => e.id === entryId)!;
  return [entry.voteCount, entry.myVotes];
};

beforeEach(() => {
  ({ db, me } = openTestDb());
  member = addUser(db, 'member');
  board = add(ROOT_BOARD_ID, 'board', 'Ideas');
  card = add(board, 'card', 'First');
  second = add(board, 'card', 'Second');
  token = publish(true);
  allow();
});

describe('votes of visitors', () => {
  it('count together with those of members, but without a name', () => {
    setBoardMember(db, me, board, member.id, 'viewer');
    setVotes(db, member, card, 1);
    vote(visitor('a'));
    vote(visitor('b'));
    vote(visitor('b'));
    expect(shown(visitor('a'))).toEqual([3, 1]);
    expect(shown()).toEqual([3, 0]);
    expect(getEntry(db, me, card)).toMatchObject({ voteCount: 3, myVotes: 0 });
    expect(listVoters(db, me, card)).toEqual({
      voters: [expect.objectContaining({ username: 'member', count: 1 })],
      visitors: { people: 2, votes: 2 },
    });
    expect(JSON.stringify(getPublicBoard(db, token))).not.toContain('member');
    vote(visitor('a'), card, 0);
    expect(shown(visitor('a'))).toEqual([2, 0]);
  });

  it('need a new ID the first time, of which only a hash is stored', () => {
    const { newVisitor } = vote({});
    expect(newVisitor).toMatch(/^[\w-]{32}$/);
    const stored = db.prepare('SELECT visitor_id FROM visitor_votes').all();
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(newVisitor);
    expect(vote(visitor('a')).newVisitor).toBeNull();
    // Without a vote there is nothing to remember
    expect(vote({}, card, 0).newVisitor).toBeNull();
  });

  it('belong to the account of people who have access to the board', () => {
    vote({ actor: me, visitorId: 'a' });
    expect(listVoters(db, me, card)).toMatchObject({
      voters: [{ username: 'me' }],
      visitors: { people: 0 },
    });
    expect(shown({ actor: me })).toEqual([1, 1]);
    // The board is not shared with this person
    vote({ actor: member, visitorId: 'a' });
    expect(listVoters(db, me, card).visitors.people).toBe(1);
    expect(shown({ actor: member, visitorId: 'a' })).toEqual([2, 1]);
  });

  it('move to the account after signing in, on boards the person has access to', () => {
    vote(visitor('a'));
    vote(visitor('b'));
    adoptVisitorVotes(db, { actor: member, visitorId: 'a' });
    expect(listVoters(db, me, card).visitors.people).toBe(2);

    setBoardMember(db, me, board, member.id, 'viewer');
    adoptVisitorVotes(db, { visitorId: 'a' });
    expect(listVoters(db, me, card).visitors.people).toBe(2);
    for (let i = 0; i < 2; i++) adoptVisitorVotes(db, { actor: member, visitorId: 'a' });
    expect(listVoters(db, me, card)).toMatchObject({
      voters: [{ username: 'member', count: 1 }],
      visitors: { people: 1, votes: 1 },
    });

    // On a page from before signing in, this takes back the vote instead of adding another one
    vote(visitor('c'));
    vote({ actor: me, visitorId: 'c' }, card, 0);
    expect(listVoters(db, me, card)).toMatchObject({
      voters: [{ username: 'member' }],
      visitors: { people: 1 },
    });
  });

  it('are not added up when they move, and never exceed the limit', () => {
    allow(5, true);
    const third = add(board, 'card', 'Third');
    setVotes(db, me, card, 2);
    setVotes(db, me, second, 1);
    vote(visitor('a'), card, 1);
    vote(visitor('a'), second, 3);
    vote(visitor('a'), third, 1);
    adoptVisitorVotes(db, { actor: me, visitorId: 'a' });
    const mine = () => [card, second, third].map((id) => getEntry(db, me, id).myVotes);
    expect(mine()).toEqual([2, 3, 0]);
    expect(db.prepare('SELECT * FROM visitor_votes').all()).toEqual([]);

    // Votes from before the limit was lowered stay with the account, but do not become more
    allow(3, true);
    vote(visitor('a'), third, 2);
    adoptVisitorVotes(db, { actor: me, visitorId: 'a' });
    expect(mine()).toEqual([2, 3, 0]);
  });

  it('follow the rules of the board', () => {
    expect(() => vote(visitor('a'), card, 2)).toThrow('only get one vote');
    allow(3, true);
    vote(visitor('a'), card, 2);
    expect(() => vote(visitor('a'), second, 2)).toThrow('3 votes');
    vote(visitor('a'), second);
    vote(visitor('b'), second, 3);
    expect(shown({}, second)).toEqual([4, 0]);
    expect(listVoters(db, me, second).visitors).toEqual({ people: 2, votes: 4 });
    expect(() => vote(visitor('a'), add(board, 'board', 'Inner'))).toThrow('Only cards and links');
    updateEntry(db, me, second, { archived: true });
    expect(() => vote(visitor('c'), second)).toThrow('not found');
  });

  it('need the permission of the owner, also for boards inside', () => {
    vote(visitor('a'));
    expect(publish(false)).toBe(token);
    expect(getPublicBoard(db, token).voting).toBeNull();
    expect(shown(visitor('a'))).toEqual([0, 0]);
    expect(() => vote(visitor('b'))).toThrow('turned off');
    expect(() => vote({ actor: me })).toThrow('turned off');
    vote(visitor('a'), card, 0);

    publish(true);
    const inner = add(board, 'collection', 'Inner');
    const innerCard = add(inner, 'card', 'Inside');
    expect(getPublicBoard(db, token, inner).voting).toBeNull();
    expect(() => vote(visitor('a'), innerCard)).toThrow('turned off');
    allow(null, false, inner);
    vote(visitor('a'), innerCard);
    expect(getPublicBoard(db, token, inner).columns[0].entries[0].voteCount).toBe(1);
    // A vote is nothing that somebody with another link can add
    const outside = add(ROOT_BOARD_ID, 'card', 'Outside');
    expect(() => vote(visitor('a'), outside)).toThrow('not found');
  });

  it('stay when the link is revoked, come back from the trash, and end with a new round', () => {
    vote(visitor('a'));
    vote({ actor: me });
    revokePublicLink(db, me, board);
    expect(() => vote(visitor('b'))).toThrow('no longer works');
    expect(getEntry(db, me, card).voteCount).toBe(2);

    token = publish(true);
    restoreFromTrash(db, me, deleteEntry(db, me, board));
    expect(getPublicBoard(db, token).voting?.enabled).toBe(true);
    expect(shown(visitor('a'))).toEqual([2, 1]);
    removeAllVotes(db, me, board);
    expect(shown(visitor('a'))).toEqual([0, 0]);
  });

  it('are limited, so that scripts cannot fill the database', () => {
    const limit = createRateLimit(2, 1000);
    expect([0, 1, 2].map((t) => limit.take('a', t))).toEqual([true, true, false]);
    expect(limit.take('b', 2)).toBe(true);
    expect(limit.take('a', 1000)).toBe(true);

    db.prepare(
      `INSERT INTO visitor_votes (entry_id, visitor_id)
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       SELECT ?1, 'v' || i FROM n`,
    ).run(card, MAX_VISITORS_PER_BOARD);
    expect(() => vote(visitor('new'), second)).toThrow('more visitors');
    vote(visitor('v1'), second);
  });
});

describe('live updates of public boards', () => {
  const open = (options: { client?: string; since?: string; address?: string } = {}) => {
    const reader = openPublicEventStream(db, token, {
      address: options.address ?? 'live',
      client: options.client ?? null,
      since: options.since ?? null,
    }).getReader();
    let text = '';
    let isClosed = false;
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      isClosed = true;
    })();
    return {
      /** Lines with data since the last call. */
      take: async () => {
        await new Promise((r) => setTimeout(r));
        const data = text.split('\n').filter((line) => line.startsWith('data:'));
        text = '';
        return data;
      },
      isClosed: () => isClosed,
      close: () => reader.cancel(),
    };
  };

  it('announce changes on the board and inside it, but never what has changed', async () => {
    const inner = add(board, 'collection', 'Inner');
    const deep = add(inner, 'board', 'Deep');
    const label = createLabel(db, me, { name: 'Label', color: 'red' });
    const outside = add(ROOT_BOARD_ID, 'card', 'Outside');
    const page = open();
    await page.take();
    for (const change of [
      () => updateEntry(db, me, board, { title: 'New title' }),
      () => updateEntry(db, me, card, { title: 'New title' }),
      () => add(deep, 'card', 'New'),
      () => vote(visitor('a')),
      () => adoptVisitorVotes(db, { actor: me, visitorId: 'a' }),
      () => updateLabel(db, me, label.id, { name: 'Other' }),
      () => deleteEntry(db, me, second),
    ]) {
      change();
      expect(await page.take(), String(change)).toEqual(['data: {}']);
    }
    updateEntry(db, me, outside, { title: 'Hidden' });
    expect(await page.take()).toEqual([]);
    await page.close();
  });

  it('tell a page that it has missed something', async () => {
    const since = publicVersion(board);
    updateEntry(db, me, card, { title: 'Changed' });
    await new Promise((r) => setTimeout(r));
    const late = open({ since });
    expect(await late.take()).toEqual(['data: {}']);
    const current = open({ since: publicVersion(board) });
    expect(await current.take()).toEqual([]);
    await Promise.all([late.close(), current.close()]);
  });

  it('end with the link', async () => {
    const outer = add(ROOT_BOARD_ID, 'board', 'Outer');
    // The first admin cannot be disabled
    db.exec('UPDATE users SET is_first_admin = 0');
    for (const end of [
      () => revokePublicLink(db, me, board),
      () => updateUser(db, me.id, { disabled: true }),
      () => {
        updateEntry(db, me, board, { targetBoardId: outer });
        deleteEntry(db, me, outer);
      },
    ]) {
      token = publish(true);
      const page = open();
      await page.take();
      end();
      expect((await page.take()).length, String(end)).toBeGreaterThan(0);
      expect(page.isClosed(), String(end)).toBe(true);
      expect(() => open()).toThrow('no longer works');
      updateUser(db, me.id, { disabled: false });
    }
  });

  it('have a limit for each address', async () => {
    const pages = Array.from({ length: MAX_PUBLIC_STREAMS_PER_ADDRESS }, () => open());
    expect(() => open()).toThrow('Too many');
    const other = open({ address: 'other' });
    await pages[0].close();
    pages[0] = open();
    await Promise.all([...pages, other].map((p) => p.close()));
  });
});
