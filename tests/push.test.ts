import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import { createSession, deleteSessionByHash, hashToken } from '../src/lib/server/auth.js';
import { createEntry, getBoardDetail, updateEntry } from '../src/lib/server/boards.js';
import { addComment } from '../src/lib/server/comments.js';
import { exportWorkspace } from '../src/lib/server/export.js';
import { listInbox, markAsRead } from '../src/lib/server/inbox.js';
import { postToPublicUrl } from '../src/lib/server/link-preview.js';
import { setBoardMember } from '../src/lib/server/members.js';
import {
  addPushDevice,
  describeBrowser,
  listPushDevices,
  pushPublicKey,
  removePushDevice,
  transport,
} from '../src/lib/server/push.js';
import { sendReminders } from '../src/lib/server/reminders.js';
import { updateSettings } from '../src/lib/server/settings.js';
import { updateUser } from '../src/lib/server/users.js';
import { createVapidKey, encryptMessage, vapidHeader } from '../src/lib/server/web-push.js';
import { addUser, openTestDb } from './helpers.js';

const bytes = (value: string) => Buffer.from(value, 'base64url');
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Stands for a browser: has the private key, so it can read messages. */
class Device {
  ecdh = crypto.createECDH('prime256v1');
  secret = crypto.randomBytes(16);
  endpoint: string;
  keys: { p256dh: string; auth: string };

  constructor(endpoint = `https://push.example.com/${crypto.randomUUID()}`) {
    this.endpoint = endpoint;
    const p256dh = this.ecdh.generateKeys('base64url');
    this.keys = { p256dh, auth: this.secret.toString('base64url') };
  }

  read(body: Buffer): string {
    const sender = body.subarray(21, 86);
    const hkdf = (key: Buffer, salt: Buffer, info: string | Buffer, length: number) =>
      Buffer.from(crypto.hkdfSync('sha256', key, salt, info, length));
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), this.ecdh.getPublicKey(), sender]);
    const key = hkdf(this.ecdh.computeSecret(sender), this.secret, info, 32);
    const salt = body.subarray(0, 16);
    const decipher = crypto.createDecipheriv(
      'aes-128-gcm',
      hkdf(key, salt, 'Content-Encoding: aes128gcm\0', 16),
      hkdf(key, salt, 'Content-Encoding: nonce\0', 12),
    );
    decipher.setAuthTag(body.subarray(-16));
    const text = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()]);
    expect(text.at(-1)).toBe(2);
    return text.subarray(0, -1).toString();
  }
}

describe('the encryption', () => {
  it('matches the example in RFC 8291', () => {
    const body = encryptMessage(
      'When I grow up, I want to be a watermelon',
      {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
      {
        salt: bytes('DGv6ra1nlYgDCS1FRnbzlw'),
        privateKey: bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'),
      },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
        'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
        'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('signs requests for one push service and a limited time', () => {
    const jwk = createVapidKey();
    const now = Date.UTC(2026, 0, 1);
    const header = vapidHeader(jwk, 'https://push.example.com/a/b', 'https://m.example.com', now);
    const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(header)!;
    const [head, payload, signature] = token.split('.');
    expect(JSON.parse(bytes(payload).toString())).toEqual({
      aud: 'https://push.example.com',
      exp: now / 1000 + 12 * 60 * 60,
      sub: 'https://m.example.com',
    });
    const point = bytes(key);
    const publicKey = crypto.createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
    });
    const isValid = crypto.verify(
      'sha256',
      Buffer.from(`${head}.${payload}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      bytes(signature),
    );
    expect(isValid).toBe(true);
  });
});

describe('push messages', () => {
  let db: DatabaseSync;
  let me: Actor;
  let anna: Actor;
  let board: string;
  let session: string;
  let sent: Array<{ url: string; headers: Record<string, string>; body: Buffer }>;
  let status: number;

  const firstColumn = (id: string) => getBoardDetail(db, me, id).columns[0].id;
  const add = (title: string) =>
    createEntry(db, me, firstColumn(board), { type: 'card', title }).id;
  const assign = (id: string) => updateEntry(db, me, id, { assigneeIds: [anna.id] });
  const register = (device: Device, hash = session, isSilent = true) =>
    addPushDevice(db, anna, hash, { ...device, userAgent: 'Firefox', isSilent });
  const messages = async (device: Device) => {
    await settle();
    const own = sent.filter((s) => s.url === device.endpoint);
    sent = [];
    return own.map((s) => JSON.parse(device.read(s.body)));
  };

  beforeEach(() => {
    ({ db, me } = openTestDb());
    anna = addUser(db, 'anna');
    session = hashToken(createSession(db, anna.id));
    board = createEntry(db, me, firstColumn(ROOT_BOARD_ID), { type: 'board', title: 'B' }).id;
    setBoardMember(db, me, board, anna.id, 'editor');
    sent = [];
    status = 201;
    vi.spyOn(transport, 'check').mockResolvedValue(undefined as never);
    vi.spyOn(transport, 'post').mockImplementation(async (url, headers, body) => {
      sent.push({ url, headers, body });
      return { status };
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('tell about new items in the inbox, encrypted for the device', async () => {
    const device = new Device();
    await register(device, session, false);
    expect(await messages(device)).toMatchObject([{ title: 'Matryo', ids: [] }]);

    const card = add('Secret title');
    assign(card);
    await settle();
    expect(sent).toHaveLength(1);
    expect(sent[0].body.toString('latin1')).not.toContain('Secret');
    expect(sent[0].headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '259200' });
    expect(sent[0].headers.Authorization).toContain(`k=${pushPublicKey(db)}`);
    expect(await messages(device)).toEqual([
      {
        title: 'Secret title',
        body: 'me assigned you',
        url: `/boards/${board}#entry-${card}`,
        tag: `assigned-${card}`,
        ids: [listInbox(db, anna).items[0].id],
      },
    ]);
  });

  it('are in the language of whoever gets them', async () => {
    const device = new Device();
    await register(device, session, false);
    await settle();
    sent.length = 0;
    updateSettings(db, anna, { language: 'de' });
    assign(add('Milk'));
    await settle();
    expect(await messages(device)).toMatchObject([{ body: 'me hat dir das zugewiesen' }]);
  });

  it('become a single one if there are many, and leave out what is read or gone', async () => {
    const device = new Device();
    await register(device);
    for (const title of ['1', '2', '3', '4']) assign(add(title));
    expect(await messages(device)).toMatchObject([
      { body: '4 new items in your inbox', url: '/inbox' },
    ]);
    assign(add('5'));
    markAsRead(db, anna, { upTo: 1000 });
    expect(await messages(device)).toEqual([]);
    updateSettings(db, anna, { inboxCommented: false });
    addComment(db, me, add('6'), 'Hi');
    expect(await messages(device)).toEqual([]);
  });

  it('are sent for reminders', async () => {
    const device = new Device();
    await register(device);
    updateSettings(db, anna, { timeZone: 'UTC' });
    const card = add('Due');
    assign(card);
    updateEntry(db, me, card, { dueDate: '2026-03-10' });
    await messages(device);
    sendReminders(db, new Date('2026-03-09T12:00:00Z'));
    expect(await messages(device)).toEqual([]);
    sendReminders(db, new Date('2026-03-10T12:00:00Z'));
    expect(await messages(device)).toMatchObject([{ title: 'Due', tag: `due-${card}` }]);
  });

  it('end with the session, the device, and the account', async () => {
    const [one, two] = [new Device(), new Device()];
    const second = hashToken(createSession(db, anna.id));
    await register(one);
    await register(two, second);
    expect(listPushDevices(db, anna, second).map((d) => d.isCurrent)).toContain(true);
    deleteSessionByHash(db, session);
    assign(add('A'));
    await settle();
    expect(sent.map((s) => s.url)).toEqual([two.endpoint]);

    sent = [];
    db.exec(`UPDATE sessions SET expires_at = datetime('now', '-1 minute')`);
    assign(add('B'));
    expect(await messages(two)).toEqual([]);
    expect(listPushDevices(db, anna, second)).toEqual([]);

    const third = hashToken(createSession(db, anna.id));
    const device = new Device();
    await register(device, third);
    const [{ id }] = listPushDevices(db, anna, third);
    expect(() => removePushDevice(db, me, id)).toThrow('Device not found');
    updateUser(db, anna.id, { disabled: true });
    expect(db.prepare('SELECT COUNT(*) AS n FROM push_devices').get()).toEqual({ n: 0 });
  });

  it('go to whoever used the browser last', async () => {
    const device = new Device();
    await register(device);
    const mine = hashToken(createSession(db, me.id));
    await addPushDevice(db, me, mine, { ...device, userAgent: '', isSilent: true });
    expect(listPushDevices(db, anna, session)).toEqual([]);
    expect(listPushDevices(db, me, mine)).toMatchObject([{ name: 'Browser', isCurrent: true }]);
  });

  it('stop for devices that no longer exist, and try again after an outage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const device = new Device();
    await register(device);
    status = 503;
    assign(add('A'));
    await settle();
    status = 201;
    vi.advanceTimersByTime(60_000);
    await settle();
    expect(sent).toHaveLength(2);

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    status = 403;
    assign(add('B'));
    await settle();
    expect(log.mock.calls[0][0]).toBe(
      '[matryo] push.example.com refused a push message: status 403',
    );
    status = 410;
    assign(add('C'));
    await settle();
    expect(listPushDevices(db, anna, session)).toEqual([]);
  });

  it('need an address on the internet and working keys', async () => {
    const device = new Device();
    vi.mocked(transport.check).mockRestore();
    const at = (endpoint: string) => register(new Device(endpoint));
    await expect(at('http://push.example.com/a')).rejects.toThrow('needs HTTPS');
    await expect(at('https://127.0.0.1/a')).rejects.toThrow('private');
    await expect(at('https://localhost/a')).rejects.toThrow('private');
    await expect(postToPublicUrl('https://10.0.0.1/a', {}, Buffer.from('x'))).rejects.toThrow(
      'private',
    );
    device.keys.p256dh = Buffer.alloc(65, 4).toString('base64url');
    await expect(register(device)).rejects.toThrow('keys that do not work');
    device.keys = { ...new Device().keys, auth: 'AAAA' };
    await expect(register(device)).rejects.toThrow('keys that do not work');
    expect(listPushDevices(db, anna, session)).toEqual([]);
  });

  it('keep the keys out of exports', async () => {
    const key = pushPublicKey(db);
    expect(pushPublicKey(db)).toBe(key);
    const { value } = db.prepare(`SELECT value FROM app_meta WHERE key = 'vapid_key'`).get() as {
      value: string;
    };
    const { d } = JSON.parse(value) as { d: string };
    const text = JSON.stringify(exportWorkspace(db, me));
    expect(text).not.toContain(d);
    expect(text).not.toContain('vapid');
  });

  it.each([
    ['Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1', 'Safari on iPhone'],
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0', 'Edge on Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0', 'Firefox on Linux'],
    ['', 'Browser'],
  ])('name the browser %s', (userAgent, name) => {
    expect(describeBrowser(userAgent)).toBe(name);
  });
});
