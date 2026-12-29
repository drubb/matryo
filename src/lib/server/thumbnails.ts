import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Sharp, SharpOptions } from 'sharp';
import { startJob } from './jobs.js';
import { getUploadsDir } from './uploads.js';

/**
 * Small versions of uploaded images for cards. They are made when a browser first asks for one, and
 * the original always stays as it is.
 */

/** Cards are about 300 pixels wide, and screens can have twice as many pixels or more. */
const WIDTH = 640;
const QUALITY = 78;
/** Smaller files are not worth the effort. */
const MIN_BYTES = 20 * 1024;
/** Enough for photos of phones. A small file can claim to be huge and fill the memory. */
const MAX_PIXELS = 50_000_000;
/** The rest of the server needs the same threads, for example to read files. */
const MAX_PARALLEL = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The formats of uploads. Files can contain something else than their name says. */
const DECODERS = [
  'VipsForeignLoadPng',
  'VipsForeignLoadJpeg',
  'VipsForeignLoadWebp',
  'VipsForeignLoadNsgif',
  'VipsForeignLoadHeif',
];

interface ThumbnailOptions {
  uploadsDir?: string;
  dir?: string;
}

type OpenImage = (file: string, options: SharpOptions) => Sharp;

let opening: Promise<OpenImage | null> | undefined;

/** Loads the image library, which has native code. Without it, everyone gets the originals. */
function loadLibrary(): Promise<OpenImage | null> {
  opening ??= import('sharp').then(
    ({ default: sharp }) => {
      sharp.block({ operation: ['VipsForeignLoad'] });
      sharp.unblock({ operation: DECODERS });
      // Files are read once, so keeping them open has no use.
      sharp.cache(false);
      return sharp;
    },
    (err) => {
      console.error('[matryo] Cards show full-size images, since sharp cannot be loaded:', err);
      return null;
    },
  );
  return opening;
}

/** A cache that can be made again, so it stays out of `uploads/`, backups, and exports. */
export function getThumbnailsDir(): string {
  return path.join(path.dirname(getUploadsDir()), 'thumbnails');
}

const waiting: Array<() => void> = [];
let active = 0;

async function takeTurn<T>(run: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else active += 1;
  try {
    return await run();
  } finally {
    // The next one takes over this place
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

/** Returns an empty file if the original is the better choice. */
async function shrink(open: OpenImage, source: string, size: number): Promise<Buffer> {
  const image = open(source, { limitInputPixels: MAX_PIXELS });
  const { pages = 1 } = await image.metadata();
  if (pages > 1) return Buffer.alloc(0); // It would no longer move
  const small = await image
    .autoOrient()
    .resize({ width: WIDTH, withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toBuffer();
  return small.byteLength < size ? small : Buffer.alloc(0);
}

async function makeThumbnail(source: string, target: string): Promise<Buffer | null> {
  const stored = await fs.readFile(target).catch(() => null);
  if (stored) return stored;
  const stat = await fs.stat(source).catch(() => null);
  if (!stat || stat.size < MIN_BYTES) return null;
  const open = await loadLibrary();
  if (!open) return null;

  // Damaged images and those that are too large fail here
  const small = await takeTurn(() => shrink(open, source, stat.size)).catch(() => null);
  if (!small) return null;
  try {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmp, small);
    await fs.rename(tmp, target);
  } catch (err) {
    console.error('[matryo] Could not store a thumbnail:', err);
  }
  return small;
}

const inFlight = new Map<string, Promise<Buffer | null>>();

/** Returns a small WebP version of an uploaded image, or null if the original has to do. */
export async function getThumbnail(
  filename: string,
  options: ThumbnailOptions = {},
): Promise<Buffer | null> {
  const source = path.join(options.uploadsDir ?? getUploadsDir(), filename);
  const target = path.join(options.dir ?? getThumbnailsDir(), `${filename}.webp`);
  let making = inFlight.get(target);
  if (!making) {
    making = makeThumbnail(source, target).finally(() => inFlight.delete(target));
    inFlight.set(target, making);
  }
  const small = await making;
  return small && small.byteLength > 0 ? small : null;
}

/** Deletes thumbnails of images that are gone. */
export async function cleanupThumbnails(options: ThumbnailOptions = {}): Promise<number> {
  const dir = options.dir ?? getThumbnailsDir();
  const files = await fs.readdir(dir).catch(() => [] as string[]);
  if (files.length === 0) return 0;
  const originals = new Set(await fs.readdir(options.uploadsDir ?? getUploadsDir()));
  let deleted = 0;
  for (const file of files) {
    if (file.endsWith('.webp') && originals.has(file.slice(0, -'.webp'.length))) continue;
    await fs.rm(path.join(dir, file), { force: true });
    deleted += 1;
  }
  return deleted;
}

export function scheduleThumbnailCleanup(): void {
  startJob('Thumbnail cleanup', DAY_MS, () => cleanupThumbnails());
}
