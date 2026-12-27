import { m } from '#lib/paraglide/messages.js';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { entryHref } from '#lib/hrefs.js';
import { describeInboxItem } from '#lib/inbox-text.js';
import type { PushDevice } from '#lib/types.js';
import type { Actor } from './access.js';
import { withTransaction } from './db.js';
import { DomainError } from './errors.js';
import { getUnreadItems } from './inbox.js';
import { assertPublicHttpUrl, postToPublicUrl } from './link-preview.js';
import { localeOf, withLocale } from './locale.js';
import {
  checkPushKeys,
  createVapidKey,
  encryptMessage,
  vapidHeader,
  vapidPublicKey,
  type PushKeys,
} from './web-push.js';

const META_VAPID_KEY = 'vapid_key';
const MAX_DEVICES = 20;
/** More new items than this become a single message. */
const MAX_SINGLE_MESSAGES = 3;
/** How long the push service keeps a message for a device that is off. */
const MESSAGE_TTL_SECONDS = 3 * 24 * 60 * 60;
const RETRY_MS = 60 * 1000;

/** What the service worker gets. */
interface PushMessage {
  title: string;
  body: string;
  url: string;
  /** A later message with the same tag replaces this one on the device. */
  tag: string;
  /** Items of the inbox that are read once the message was opened. */
  ids: number[];
}

interface DeviceRow extends PushKeys {
  id: string;
  endpoint: string;
}

/** Tests replace this, since they must not contact a real push service. */
export const transport = { check: assertPublicHttpUrl, post: postToPublicUrl };

/** Only devices whose session has not ended get messages. */
const ACTIVE_DEVICES = `FROM push_devices d
  JOIN sessions s ON s.token_hash = d.session_hash AND datetime(s.expires_at) > datetime('now')
  JOIN users u ON u.id = d.user_id AND u.disabled_at IS NULL
  WHERE d.user_id = ?`;

function vapidKey(db: DatabaseSync): string {
  const read = db.prepare('SELECT value FROM app_meta WHERE key = ?');
  const row = read.get(META_VAPID_KEY) as { value: string } | undefined;
  if (row) return row.value;
  const key = createVapidKey();
  db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?)').run(META_VAPID_KEY, key);
  return key;
}

export const pushPublicKey = (db: DatabaseSync): string => vapidPublicKey(vapidKey(db));

/** Push services want to know who sends messages, and some refuse addresses without HTTPS. */
function contact(): string {
  const origin = process.env.ORIGIN?.trim() ?? '';
  return origin.startsWith('https://') ? origin : 'https://localhost';
}

/** `Chrome on Android`, as far as the browser tells. */
export function describeBrowser(userAgent: string): string {
  const find = (names: Array<[RegExp, string]>) => names.find(([re]) => re.test(userAgent))?.[1];
  const browser = find([
    [/Edg/, 'Edge'],
    [/OPR/, 'Opera'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ]);
  const system = find([
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/CrOS/, 'ChromeOS'],
    [/Windows/, 'Windows'],
    [/Mac OS X/, 'Mac'],
    [/Linux/, 'Linux'],
  ]);
  const name = browser ?? 'Browser';
  return system ? m.browser_on_system({ browser: name, system }) : name;
}

export function listPushDevices(
  db: DatabaseSync,
  actor: Actor,
  sessionHash: string | null,
): PushDevice[] {
  const rows = db
    .prepare(
      `SELECT d.id, d.name, d.created_at, d.session_hash ${ACTIVE_DEVICES} ORDER BY d.created_at DESC`,
    )
    .all(actor.id) as Array<{ id: string; name: string; created_at: string; session_hash: string }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    isCurrent: row.session_hash === sessionHash,
  }));
}

/**
 * Sends messages to a browser from now on. It belongs to the session, so signing out, a new
 * password, and disabling the account end the messages. Sends one right away as a confirmation.
 */
export async function addPushDevice(
  db: DatabaseSync,
  actor: Actor,
  sessionHash: string,
  input: { endpoint: string; keys: PushKeys; userAgent: string; isSilent?: boolean },
): Promise<void> {
  const { endpoint, keys, userAgent } = input;
  if (!endpoint.startsWith('https://')) {
    throw new DomainError(400, m.the_address_of_the_push_service_needs());
  }
  try {
    checkPushKeys(keys);
  } catch {
    throw new DomainError(400, m.the_browser_sent_keys_that_do_not());
  }
  await transport.check(endpoint);
  const device: DeviceRow = { id: crypto.randomUUID(), endpoint, ...keys };
  withTransaction(db, () => {
    // A browser has one session and one address, and may have been used by somebody else before.
    db.prepare('DELETE FROM push_devices WHERE endpoint = ? OR session_hash = ?').run(
      endpoint,
      sessionHash,
    );
    const { n } = db.prepare(`SELECT COUNT(*) AS n ${ACTIVE_DEVICES}`).get(actor.id) as {
      n: number;
    };
    if (n >= MAX_DEVICES) throw new DomainError(400, m.remove_another_device_first());
    db.prepare(
      `INSERT INTO push_devices (id, user_id, session_hash, endpoint, p256dh, auth, name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      device.id,
      actor.id,
      sessionHash,
      endpoint,
      keys.p256dh,
      keys.auth,
      describeBrowser(userAgent),
    );
  });
  if (input.isSilent) return;
  void send(db, device, {
    title: 'Matryo',
    body: m.new_items_in_your_inbox_appear_here(),
    url: '/inbox',
    tag: 'welcome',
    ids: [],
  });
}

export function removePushDevice(db: DatabaseSync, actor: Actor, id: string): void {
  const { changes } = db
    .prepare('DELETE FROM push_devices WHERE id = ? AND user_id = ?')
    .run(id, actor.id);
  if (Number(changes) === 0) throw new DomainError(404, m.device_not_found());
}

let queue: Array<{ db: DatabaseSync; user: Actor; itemId: number }> = [];

/** Sends a new item of the inbox to the user's devices, once the transaction is complete. */
export function queuePush(db: DatabaseSync, user: Actor, itemId: number): void {
  if (queue.length === 0) queueMicrotask(deliver);
  queue.push({ db, user, itemId });
}

function deliver(): void {
  const items = queue;
  queue = [];
  for (const group of Map.groupBy(items, (i) => i.user.id).values()) {
    const [{ db, user }] = group;
    try {
      const devices = db
        .prepare(`SELECT d.id, d.endpoint, d.p256dh, d.auth ${ACTIVE_DEVICES}`)
        .all(user.id) as unknown as DeviceRow[];
      if (devices.length === 0) continue;
      const messages = withLocale(localeOf(db, user), () =>
        buildMessages(
          db,
          user,
          group.map((i) => i.itemId),
        ),
      );
      for (const device of devices) {
        for (const message of messages) void send(db, device, message);
      }
    } catch (err) {
      console.error('[matryo] Failed to prepare push messages:', err);
    }
  }
}

function buildMessages(db: DatabaseSync, user: Actor, itemIds: number[]): PushMessage[] {
  const items = getUnreadItems(db, user, itemIds);
  if (items.length > MAX_SINGLE_MESSAGES) {
    return [
      {
        title: 'Matryo',
        body: m.count_new_items_in_your_inbox({ count: items.length }),
        url: '/inbox',
        tag: 'several',
        ids: [],
      },
    ];
  }
  return items.map((item) => ({
    title: item.entry.title,
    body: describeInboxItem(item),
    url: entryHref(item.entry),
    tag: `${item.kind}-${item.entry.id}`,
    ids: [item.id],
  }));
}

async function send(
  db: DatabaseSync,
  device: DeviceRow,
  message: PushMessage,
  isRetry = false,
): Promise<void> {
  let problem: string;
  try {
    const { status } = await transport.post(
      device.endpoint,
      {
        Authorization: vapidHeader(vapidKey(db), device.endpoint, contact()),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(MESSAGE_TTL_SECONDS),
      },
      encryptMessage(JSON.stringify(message), device),
    );
    if (status >= 200 && status < 300) return;
    if (status === 404 || status === 410) {
      // The browser has turned messages off, or no longer exists.
      db.prepare('DELETE FROM push_devices WHERE id = ?').run(device.id);
      return;
    }
    problem = `status ${status}`;
    if (status !== 429 && status < 500) isRetry = true;
  } catch (err) {
    problem = err instanceof Error ? err.message : String(err);
  }
  if (!isRetry) {
    setTimeout(() => {
      const isKnown = db.prepare('SELECT 1 AS hit FROM push_devices WHERE id = ?').get(device.id);
      if (isKnown) void send(db, device, message, true);
    }, RETRY_MS).unref();
    return;
  }
  // Without the rest of the address, which is as good as a password for sending messages
  console.error(`[matryo] ${new URL(device.endpoint).host} refused a push message: ${problem}`);
}
