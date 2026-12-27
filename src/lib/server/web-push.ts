import crypto from 'node:crypto';

/** What a browser hands out for a device. Both keys are base64url. */
export interface PushKeys {
  /** Public key of the device, as an uncompressed point on the curve P-256. */
  p256dh: string;
  auth: string;
}

const RECORD_SIZE = 4096;
const VAPID_TTL_SECONDS = 12 * 60 * 60;

const hkdf = (key: Buffer, salt: Buffer, info: string | Buffer, length: number) =>
  Buffer.from(crypto.hkdfSync('sha256', key, salt, info, length));

/** Throws if a device sent something else than keys. */
export function checkPushKeys({ p256dh, auth }: PushKeys): void {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  ecdh.computeSecret(Buffer.from(p256dh, 'base64url'));
  if (Buffer.from(auth, 'base64url').length !== 16) throw new Error('Unexpected length');
}

/**
 * Encrypts a message so that only the device can read it, and not the push service in between
 * (RFC 8291). `fixed` is for the example in the RFC, since salt and key have to be random.
 */
export function encryptMessage(
  message: string,
  keys: PushKeys,
  fixed?: { salt: Buffer; privateKey: Buffer },
): Buffer {
  const devicePublic = Buffer.from(keys.p256dh, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const ownPublic = ecdh.getPublicKey();
  const salt = fixed?.salt ?? crypto.randomBytes(16);

  const info = Buffer.concat([Buffer.from('WebPush: info\0'), devicePublic, ownPublic]);
  const secret = ecdh.computeSecret(devicePublic);
  const key = hkdf(secret, Buffer.from(keys.auth, 'base64url'), info, 32);
  const cipher = crypto.createCipheriv(
    'aes-128-gcm',
    hkdf(key, salt, 'Content-Encoding: aes128gcm\0', 16),
    hkdf(key, salt, 'Content-Encoding: nonce\0', 12),
  );
  const header = Buffer.alloc(5);
  header.writeUInt32BE(RECORD_SIZE);
  header.writeUInt8(ownPublic.length, 4);
  return Buffer.concat([
    salt,
    header,
    ownPublic,
    cipher.update(message, 'utf8'),
    // Marks the end of the last record
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/** Creates the key that push services recognize this instance by, as a JSON Web Key. */
export function createVapidKey(): string {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return JSON.stringify(privateKey.export({ format: 'jwk' }));
}

/** The public part, in the form that browsers and push services expect. */
export function vapidPublicKey(jwk: string): string {
  const { x, y } = JSON.parse(jwk) as { x: string; y: string };
  return Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x, 'base64url'),
    Buffer.from(y, 'base64url'),
  ]).toString('base64url');
}

/** Signs a request to a push service (RFC 8292). `contact` is an address of the sender. */
export function vapidHeader(
  jwk: string,
  endpoint: string,
  contact: string,
  now = Date.now(),
): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const content = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + VAPID_TTL_SECONDS,
    sub: contact,
  })}`;
  const signature = crypto.sign('sha256', Buffer.from(content), {
    key: crypto.createPrivateKey({ key: JSON.parse(jwk), format: 'jwk' }),
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${content}.${signature.toString('base64url')}, k=${vapidPublicKey(jwk)}`;
}
