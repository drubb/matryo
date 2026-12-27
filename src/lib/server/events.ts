import { m } from '#lib/paraglide/messages.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { LiveEvent } from '#lib/types.js';
import {
  ANCESTORS,
  audienceOf,
  canAccess,
  ownBoardsParams,
  SUBTREE,
  toApiId,
  VISIBLE_BOARDS,
  type Actor,
} from './access.js';
import { isSessionActive } from './auth.js';
import { DomainError } from './errors.js';

/**
 * Tells open pages that boards have changed. Events carry IDs only. Pages load the data itself
 * through the normal endpoints, which check access.
 */
interface Subscriber {
  db: DatabaseSync;
  actor: Actor;
  sessionHash: string;
  /** Random ID of the browser tab, which does not need to hear about its own changes. */
  client: string | null;
  send: (event: LiveEvent, version: string) => void;
  close: () => void;
}

interface Change {
  source: string | null;
  /** Boards to announce per user. Collected before and after a change to reach both sides. */
  boards: Map<number, Set<string>>;
  sidebar: boolean;
  details: Set<string>;
  /** Users whose inbox has changed. */
  inbox: Set<number>;
}

const MAX_STREAMS_PER_USER = 50;
const HEARTBEAT_MS = 25_000;
/** Unread events a slow connection may pile up before it is closed. */
const MAX_BACKLOG = 100;

const subscribers = new Set<Subscriber>();
const bootId = crypto.randomUUID().slice(0, 8);
const counters = new Map<number, number>();
const sources = new AsyncLocalStorage<string | null>();
let queue: Change[] = [];

/** Remembers which tab sent the request that is handled in `run`. */
export function withEventSource<T>(client: string | null, run: () => T): T {
  return sources.run(client, run);
}

/** Changes with every event for a user, so a page can tell if it missed something. */
export function liveVersion(userId: number): string {
  return `${bootId}-${counters.get(userId) ?? 0}`;
}

function enqueue(
  boards: Change['boards'],
  sidebar: boolean,
  details: string[] = [],
  inbox: number[] = [],
): void {
  // Changes happen inside synchronous transactions, which are committed when a microtask runs.
  if (queue.length === 0) queueMicrotask(deliver);
  const source = sources.getStore() ?? null;
  let change = queue.find((c) => c.source === source);
  if (!change) {
    change = { source, boards: new Map(), sidebar: false, details: new Set(), inbox: new Set() };
    queue.push(change);
  }
  for (const [userId, ids] of boards) {
    const known = change.boards.get(userId) ?? new Set();
    for (const id of ids) known.add(id);
    change.boards.set(userId, known);
  }
  change.sidebar ||= sidebar;
  for (const id of details) change.details.add(id);
  for (const id of inbox) change.inbox.add(id);
}

function deliver(): void {
  const changes = queue;
  queue = [];
  for (const change of changes) {
    for (const userId of change.boards.keys()) {
      counters.set(userId, (counters.get(userId) ?? 0) + 1);
    }
    for (const sub of subscribers) {
      const boards = change.boards.get(sub.actor.id);
      if (!boards || (sub.client !== null && sub.client === change.source)) continue;
      try {
        if (!isSessionActive(sub.db, sub.sessionHash)) {
          sub.close();
          continue;
        }
        const visible = [...boards].filter((id) => canAccess(sub.db, sub.actor, id, 'viewer'));
        const lostAccess = visible.length < boards.size;
        sub.send(
          {
            boards: visible.map((id) => toApiId(sub.actor, id)),
            sidebar: change.sidebar || lostAccess,
            lostAccess,
            details: [...change.details].filter((id) => canAccess(sub.db, sub.actor, id, 'viewer')),
            inbox: change.inbox.has(sub.actor.id),
          },
          liveVersion(sub.actor.id),
        );
      } catch (err) {
        console.error('[matryo] Failed to send a live update:', err);
        sub.close();
      }
    }
  }
}

/** Announces a change to a single user, such as a favorite, for their other tabs. */
export function notifyUser(userId: number, boardIds: string[]): void {
  enqueue(new Map([[userId, new Set(boardIds)]]), true);
}

/** Announces new or read items to the users whose inbox they are in. */
export function notifyInbox(userIds: number[]): void {
  enqueue(new Map(userIds.map((id) => [id, new Set<string>()])), false, [], userIds);
}

/** Announces a change that is not about boards to all users, such as a template for everyone. */
export function notifyEveryone(db: DatabaseSync): void {
  const users = db.prepare('SELECT id FROM users WHERE disabled_at IS NULL').all() as Array<{
    id: number;
  }>;
  enqueue(new Map(users.map(({ id }) => [id, new Set<string>()])), true);
}

/**
 * Announces a change of an entry to everyone who can see it. Call it before and after changes that
 * affect who that is.
 */
export function notifyEntry(
  db: DatabaseSync,
  entryId: string,
  options: {
    /** Also tell people who can only see boards inside the entry. */
    inside?: boolean;
    /** Whether the sidebar shows the change. By default, that depends on the entry. */
    sidebar?: boolean;
    /** Whether comments, attached files, or votes have changed. */
    details?: boolean;
  } = {},
): void {
  const chain = db
    .prepare(
      `${ANCESTORS}
       SELECT a.id, e.type IN ('board', 'collection') AS is_board,
         EXISTS (SELECT 1 FROM favorite_entries f WHERE f.entry_id = a.id) AS is_favorite
       FROM ancestors a JOIN entries e ON e.id = a.id LIMIT 3`,
    )
    .all(entryId) as Array<{ id: string; is_board: number; is_favorite: number }>;
  if (chain.length === 0) return;

  // The entry itself, the board around it, and the one around that, which shows counts.
  const boards = new Map<number, Set<string>>();
  const add = (userId: number, boardId: string) => {
    boards.set(userId, (boards.get(userId) ?? new Set()).add(boardId));
  };
  for (const { id, is_board } of chain) {
    if (is_board) for (const userId of audienceOf(db, id)) add(userId, id);
  }
  if (options.inside) {
    const members = db
      .prepare(
        `${SUBTREE} SELECT board_id, user_id FROM board_members
         WHERE board_id IN (SELECT id FROM subtree)`,
      )
      .all(entryId) as Array<{ board_id: string; user_id: number }>;
    for (const member of members) add(member.user_id, member.board_id);
  }
  const [entry] = chain;
  const sidebar = options.sidebar ?? Boolean(entry.is_board || entry.is_favorite);
  enqueue(boards, sidebar, options.details ? [entryId] : []);
}

/** Announces a change that can affect all boards of a user, to them and to everyone they share with. */
export function notifyOwnBoards(db: DatabaseSync, owner: Actor): void {
  const members = db
    .prepare(
      `${VISIBLE_BOARDS} SELECT board_id, user_id FROM board_members
       WHERE board_id IN (SELECT id FROM visible_boards)`,
    )
    .all(...ownBoardsParams(owner)) as Array<{ board_id: string; user_id: number }>;
  const boards = new Map([[owner.id, new Set([owner.rootBoardId])]]);
  for (const member of members) {
    boards.set(member.user_id, (boards.get(member.user_id) ?? new Set()).add(member.board_id));
  }
  enqueue(boards, true);
}

/** Ends the connections of a user, for example when the account is disabled. */
export function closeStreams(userId?: number): void {
  for (const sub of subscribers) {
    if (userId === undefined || sub.actor.id === userId) sub.close();
  }
}

export function subscribe(subscriber: Subscriber): () => void {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

let joinedShutdown = false;

/** Open streams would hold up a server that waits for its connections to end. */
function closeStreamsOnShutdown(): void {
  if (joinedShutdown) return;
  joinedShutdown = true;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    // Without another listener, adding one would keep the process from ending at all.
    if (process.listenerCount(signal) > 0) process.once(signal, () => closeStreams());
  }
}

/** Opens a stream of server-sent events. `since` is the last version the page has seen. */
export function openEventStream(
  db: DatabaseSync,
  actor: Actor,
  options: { sessionHash: string; client: string | null; since: string | null },
): ReadableStream<Uint8Array> {
  const open = [...subscribers].filter((s) => s.actor.id === actor.id).length;
  if (open >= MAX_STREAMS_PER_USER) throw new DomainError(429, m.too_many_open_pages());
  closeStreamsOnShutdown();

  const encoder = new TextEncoder();
  let stop = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => controller.enqueue(encoder.encode(text));
      const send: Subscriber['send'] = (event, version) => {
        write(`id: ${version}\ndata: ${JSON.stringify(event)}\n\n`);
        if ((controller.desiredSize ?? 0) < -MAX_BACKLOG) close();
      };
      const close = () => {
        stop();
        try {
          controller.close();
        } catch {
          // The browser was faster
        }
      };
      const unsubscribe = subscribe({
        db,
        actor,
        sessionHash: options.sessionHash,
        client: options.client,
        send,
        close,
      });
      const heartbeat = setInterval(() => {
        if (isSessionActive(db, options.sessionHash)) write(': still here\n\n');
        else close();
      }, HEARTBEAT_MS);
      heartbeat.unref();
      stop = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };

      const version = liveVersion(actor.id);
      write(`retry: 3000\nid: ${version}\n: connected\n\n`);
      if (options.since && options.since !== version) {
        send({ boards: [], sidebar: true, lostAccess: true, details: [], inbox: true }, version);
      }
    },
    cancel: () => stop(),
  });
}
