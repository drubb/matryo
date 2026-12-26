import crypto from 'node:crypto';

const ARGON2_MEMORY = 65536; // 64 MiB
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_PARAM_PREFIX = `$argon2id$v=19$m=${ARGON2_MEMORY},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$`;

const DUMMY_HASH = `${ARGON2_PARAM_PREFIX}${'A'.repeat(22)}$${'A'.repeat(43)}`;

function toBase64NoPad(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/g, '');
}

function hashParams(password: string, salt: Buffer) {
  return {
    message: password,
    nonce: salt,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
    memory: ARGON2_MEMORY,
    passes: ARGON2_PASSES,
  };
}

function encode(salt: Buffer, hash: Buffer): string {
  return `${ARGON2_PARAM_PREFIX}${toBase64NoPad(salt)}$${toBase64NoPad(hash)}`;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs Argon2 outside the main thread, so that a login does not hold up other users. Only one runs
 * at a time, since each needs 64 MiB of memory and a thread that file access depends on too.
 */
function argon2(params: ReturnType<typeof hashParams>): Promise<Buffer> {
  const run = queue.then(
    () =>
      new Promise<Buffer>((resolve, reject) => {
        crypto.argon2('argon2id', params, (err, key) => (err ? reject(err) : resolve(key)));
      }),
  );
  queue = run.catch(() => undefined);
  return run;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return encode(salt, await argon2(hashParams(password, salt)));
}

/** Blocks the process. Only for creating the first account while the server starts. */
export function hashPasswordSync(password: string): string {
  const salt = crypto.randomBytes(16);
  return encode(salt, crypto.argon2Sync('argon2id', hashParams(password, salt)));
}

export function needsPasswordRehash(stored: string): boolean {
  return !stored.startsWith(ARGON2_PARAM_PREFIX);
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith('$argon2id$')) {
    // Format: $argon2id$v=19$m=<mem>,t=<passes>,p=<parallelism>$<salt-b64>$<hash-b64>
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19') return false;
    const paramMatch = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(parts[3]);
    if (!paramMatch) return false;
    const memory = Number(paramMatch[1]);
    const passes = Number(paramMatch[2]);
    const parallelism = Number(paramMatch[3]);
    if (!memory || !passes || !parallelism) return false;
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (salt.length < 8 || expected.length < 16) return false;
    try {
      const actual = await argon2({
        message: password,
        nonce: salt,
        parallelism,
        tagLength: expected.length,
        memory,
        passes,
      });
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  // Legacy scrypt fallback for seamless migration of existing accounts
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

/** Takes as long as a real check, so that the response time does not reveal which names exist. */
export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(password, DUMMY_HASH);
}
