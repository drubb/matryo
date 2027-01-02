import { m } from '#lib/paraglide/messages.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { LiveEvent } from '#lib/types.js';
import {
  ANCESTORS,
  audienceOf,
  canAccess,
  ownBoardsParams,
  requirePublicLink,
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

/** A page of somebody with a public link. It only gets to know that something has changed. */
interface PublicSubscriber {
  db: DatabaseSync;
  token: string;
  /** The board of the link. */
  boardId: string;
  address: string;
  client: string | null;
  send: (version: string) => void;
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
  /** Boards with a public link that show the change. */
  publicBoards: Set<string>;
}

const MAX_STREAMS_PER_USER = 50;
export const MAX_PUBLIC_STREAMS_PER_ADDRESS = 20;
export const MAX_PUBLIC_STREAMS_PER_LINK = 500;
const HEARTBEAT_MS = 25_000;
/** Unread events a slow connection may pile up before it is closed. */
const MAX_BACKLOG = 100;

const subscribers = new Set<Subscriber>();
const publicSubscribers = new Set<PublicSubscriber>();
const bootId = crypto.randomUUID().slice(0, 8);
const counters = new Map<number, number>();
/** Only has boards whose public page was opened, so other changes cost nothing. */
const publicCounters = new Map<string, number>();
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

/** The same for everyone who has the public link of a board. */
export function publicVersion(boardId: string): string {
  const count = publicCounters.get(boardId) ?? 0;
  publicCounters.set(boardId, count);
  return `${bootId}-${count}`;
}

function enqueue({
  boards,
  sidebar = false,
  details = [],
  inbox = [],
  publicBoards = [],
}: {
  boards: Change['boards'];
  sidebar?: boolean;
  details?: string[];
  inbox?: number[];
  publicBoards?: string[];
}): void {
  // Changes happen inside synchronous transactions, which are committed when a microtask runs.
  if (queue.length === 0) queueMicrotask(deliver);
  const source = sources.getStore() ?? null;
  let change = queue.find((c) => c.source === source);
  if (!change) {
    change = {
      source,
      boards: new Map(),
      sidebar: false,
      details: new Set(),
      inbox: new Set(),
      publicBoards: new Set(),
    };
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
  for (const id of publicBoards) change.publicBoards.add(id);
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
    deliverToPublic(change);
  }
}

function deliverToPublic({ source, publicBoards }: Change): void {
  for (const id of publicBoards) publicCounters.set(id, (publicCounters.get(id) ?? 0) + 1);
  // Any change can end a link, for example if a board around its board was deleted.
  const working = new Map<string, boolean>();
  for (const sub of publicSubscribers) {
    try {
      if (!working.has(sub.token)) working.set(sub.token, publicLinkWorks(sub.db, sub.token));
      if (!working.get(sub.token)) {
        sub.send(publicVersion(sub.boardId));
        sub.close();
      } else if (publicBoards.has(sub.boardId) && (sub.client === null || sub.client !== source)) {
        sub.send(publicVersion(sub.boardId));
      }
    } catch (err) {
      console.error('[matryo] Failed to send a live update to a public page:', err);
      sub.close();
    }
  }
}

/** Announces a change to a single user, such as a favorite, for their other tabs. */
export function notifyUser(userId: number, boardIds: string[]): void {
  enqueue({ boards: new Map([[userId, new Set(boardIds)]]), sidebar: true });
}

/** Announces new or read items to the users whose inbox they are in. */
export function notifyInbox(userIds: number[]): void {
  enqueue({ boards: new Map(userIds.map((id) => [id, new Set<string>()])), inbox: userIds });
}

/** Announces a change that is not about boards to all users, such as a template for everyone. */
export function notifyEveryone(db: DatabaseSync): void {
  const users = db.prepare('SELECT id FROM users WHERE disabled_at IS NULL').all() as Array<{
    id: number;
  }>;
  enqueue({ boards: new Map(users.map(({ id }) => [id, new Set<string>()])), sidebar: true });
}

/** Announces that all data was replaced to everyone with an open public page. */
export function notifyPublicBoards(): void {
  enqueue({ boards: new Map(), publicBoards: [...publicCounters.keys()] });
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
  enqueue({
    boards,
    sidebar,
    details: options.details ? [entryId] : [],
    publicBoards: openedPublicBoards(db, `${ANCESTORS} SELECT id FROM ancestors`, entryId),
  });
}

/** Which of the boards that a query finds have been opened with a public link. */
function openedPublicBoards(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): string[] {
  if (publicCounters.size === 0) return [];
  const rows = db.prepare(sql).all(...params) as Array<{ id: string }>;
  return rows.map(({ id }) => id).filter((id) => publicCounters.has(id));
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
  enqueue({
    boards,
    sidebar: true,
    publicBoards: openedPublicBoards(
      db,
      `${VISIBLE_BOARDS} SELECT id FROM visible_boards`,
      ...ownBoardsParams(owner),
    ),
  });
}

/** Ends the connections of a user, for example when the account is disabled. */
export function closeStreams(userId?: number): void {
  for (const sub of subscribers) {
    if (userId === undefined || sub.actor.id === userId) sub.close();
  }
  if (userId === undefined) for (const sub of publicSubscribers) sub.close();
  // Any change makes public pages check whether their link still works.
  else enqueue({ boards: new Map() });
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

const publicLinkWorks = (db: DatabaseSync, token: string): boolean => {
  try {
    requirePublicLink(db, token);
    return true;
  } catch (err) {
    if (err instanceof DomainError) return false;
    throw err;
  }
};

/** Opens a stream of server-sent events for a signed-in user. */
export function openEventStream(
  db: DatabaseSync,
  actor: Actor,
  options: { sessionHash: string; client: string | null; since: string | null },
): ReadableStream<Uint8Array> {
  const open = [...subscribers].filter((s) => s.actor.id === actor.id).length;
  if (open >= MAX_STREAMS_PER_USER) throw new DomainError(429, m.too_many_open_pages());
  const { sessionHash, client, since } = options;
  return createStream<LiveEvent>({
    isActive: () => isSessionActive(db, sessionHash),
    version: liveVersion(actor.id),
    since,
    missed: { boards: [], sidebar: true, lostAccess: true, details: [], inbox: true },
    connect: (send, close) => subscribe({ db, actor, sessionHash, client, send, close }),
  });
}

/** Opens a stream for somebody with a public link. It never says what has changed. */
export function openPublicEventStream(
  db: DatabaseSync,
  token: string,
  options: { address: string; client: string | null; since: string | null },
): ReadableStream<Uint8Array> {
  const boardId = requirePublicLink(db, token);
  const { address, client, since } = options;
  let sameAddress = 0;
  let sameLink = 0;
  for (const sub of publicSubscribers) {
    if (sub.address === address) sameAddress += 1;
    if (sub.token === token) sameLink += 1;
  }
  if (sameAddress >= MAX_PUBLIC_STREAMS_PER_ADDRESS || sameLink >= MAX_PUBLIC_STREAMS_PER_LINK) {
    throw new DomainError(429, m.too_many_open_pages());
  }
  return createStream<Record<string, never>>({
    isActive: () => publicLinkWorks(db, token),
    version: publicVersion(boardId),
    since,
    missed: {},
    connect: (send, close) => {
      const subscriber: PublicSubscriber = {
        db,
        token,
        boardId,
        address,
        client,
        send: (version) => send({}, version),
        close,
      };
      publicSubscribers.add(subscriber);
      return () => publicSubscribers.delete(subscriber);
    },
  });
}

function createStream<T>(options: {
  /** Checked now and then, since nothing announces that a session or link has expired. */
  isActive: () => boolean;
  version: string;
  /** The last version the page has seen. */
  since: string | null;
  /** Sent right away if the page has seen another version. */
  missed: T;
  /** Returns a function to stop sending. */
  connect: (send: (event: T, version: string) => void, close: () => void) => () => void;
}): ReadableStream<Uint8Array> {
  closeStreamsOnShutdown();
  const encoder = new TextEncoder();
  let stop = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => controller.enqueue(encoder.encode(text));
      const send = (event: T, version: string) => {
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
      const disconnect = options.connect(send, close);
      const heartbeat = setInterval(() => {
        if (options.isActive()) write(': still here\n\n');
        else close();
      }, HEARTBEAT_MS);
      heartbeat.unref();
      stop = () => {
        clearInterval(heartbeat);
        disconnect();
      };

      const { version, since } = options;
      write(`retry: 3000\nid: ${version}\n: connected\n\n`);
      if (since && since !== version) send(options.missed, version);
    },
    cancel: () => stop(),
  });
}

export const EVENT_STREAM_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  // Tells nginx not to hold events back
  'X-Accel-Buffering': 'no',
};
