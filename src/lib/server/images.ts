import type { Sharp, SharpInput, SharpOptions } from 'sharp';
import { sniffImageExtension } from './image-type.js';

/** Reads and writes images with sharp, for uploads and for their small versions. */

/** Enough for photos of phones. A small file can claim to be huge and fill the memory. */
export const MAX_PIXELS = 65_000_000;
/** For all frames of an animation, which are read one after the other. */
const MAX_ANIMATION_PIXELS = 300_000_000;
/** Longest side of stored images. Dialogs show about half of it, for screens with more pixels. */
const MAX_SIDE = 2560;
const QUALITY = 82;
/** The rest of the server needs the same threads, for example to read files. */
const MAX_PARALLEL = 2;

/** The formats of uploads. Files can contain something else than their name says. */
const DECODERS = [
  'VipsForeignLoadPng',
  'VipsForeignLoadJpeg',
  'VipsForeignLoadWebp',
  'VipsForeignLoadNsgif',
  'VipsForeignLoadHeif',
];

export type OpenImage = (input: SharpInput, options: SharpOptions) => Sharp;

let opening: Promise<OpenImage | null> | undefined;

/** Loads the image library, which has native code. Returns null where it does not work. */
export function loadImageLibrary(): Promise<OpenImage | null> {
  opening ??= import('sharp').then(
    ({ default: sharp }) => {
      sharp.block({ operation: ['VipsForeignLoad'] });
      sharp.unblock({ operation: DECODERS });
      // Files are read once, so keeping them open has no use.
      sharp.cache(false);
      return sharp;
    },
    (err) => {
      console.error('[matryo] Images stay as they are, since sharp cannot be loaded:', err);
      return null;
    },
  );
  return opening;
}

const waiting: Array<() => void> = [];
let active = 0;

/** Runs a task as soon as fewer than two others are working on images. */
export async function takeTurn<T>(run: () => Promise<T>): Promise<T> {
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

export type ConvertedImage =
  | { kind: 'converted'; bytes: Uint8Array }
  /** The image is fine as it is, or cannot be converted without losing its animation. */
  | { kind: 'kept' }
  /** Damaged, too large, or not an image that Matryo supports. */
  | { kind: 'unreadable' }
  /** This server cannot convert images. */
  | { kind: 'unavailable' };

async function convert(
  open: OpenImage,
  bytes: Uint8Array,
  keepDetails: boolean,
): Promise<ConvertedImage> {
  // This only reads the start of the file, so the limits can be checked first
  const info = await open(bytes, { limitInputPixels: false }).metadata();
  const { format, width, height, pages = 1 } = info;
  const animated = pages > 1;
  if (animated && width * height * pages > MAX_ANIMATION_PIXELS) return { kind: 'kept' };
  if (!animated && width * height > MAX_PIXELS) return { kind: 'unreadable' };
  // The library only knows the first frame of animated PNG files
  if (format === 'png' && Buffer.from(bytes.subarray(0, 4096)).includes('acTL')) {
    return { kind: 'kept' };
  }

  const hasMetadata = info.exif || info.xmp || info.iptc || info.icc || info.comments?.length;
  const fits = Math.max(width, height) <= MAX_SIDE;
  if (format === 'webp' && fits && !hasMetadata) {
    // Converting it again would only cost quality. Reading it finds out whether it is damaged.
    await open(bytes, { limitInputPixels: MAX_PIXELS }).stats();
    return { kind: 'kept' };
  }

  // Metadata is left out by default, so photos have to be turned before
  const image = animated
    ? open(bytes, { animated: true, limitInputPixels: false })
    : open(bytes, { limitInputPixels: MAX_PIXELS }).autoOrient();
  const lossless =
    keepDetails && (format === 'png' || (format === 'webp' && Buffer.from(bytes).includes('VP8L')));
  const converted = await image
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .webp(animated ? { quality: QUALITY, mixed: true } : { quality: QUALITY, lossless })
    .toBuffer();
  return { kind: 'converted', bytes: converted };
}

/**
 * Turns an image into WebP of a sensible size, without data about the camera, the place, or the
 * program. With `keepDetails`, screenshots lose no quality, so that small text stays clear.
 */
export async function convertImage(
  bytes: Uint8Array,
  { keepDetails }: { keepDetails: boolean },
): Promise<ConvertedImage> {
  if (!sniffImageExtension(bytes)) return { kind: 'unreadable' };
  const open = await loadImageLibrary();
  if (!open) return { kind: 'unavailable' };
  return takeTurn(() => convert(open, bytes, keepDetails)).catch(() => ({ kind: 'unreadable' }));
}
