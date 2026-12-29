import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanupThumbnails, getThumbnail } from '../src/lib/server/thumbnails.js';
import { thumbnailUrl } from '../src/lib/thumbnail-url.js';

let root: string;
let options: { uploadsDir: string; dir: string };

/** Noise, since a plain color would be too small to need a thumbnail. */
const noise = (width: number, height: number) =>
  sharp(crypto.randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });

async function add(extension: string, content: Uint8Array | string): Promise<string> {
  const name = `${crypto.randomUUID()}.${extension}`;
  await fs.writeFile(path.join(options.uploadsDir, name), content);
  return name;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'matryo-thumbnails-'));
  options = { uploadsDir: path.join(root, 'uploads'), dir: path.join(root, 'thumbnails') };
  await fs.mkdir(options.uploadsDir);
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe('getThumbnail', () => {
  it.each(['png', 'jpeg', 'webp', 'avif'] as const)('shrinks %s images once', async (format) => {
    // The least effort, since AVIF takes seconds otherwise
    const original = await noise(1000, 500).toFormat(format, { effort: 1 }).toBuffer();
    const name = await add(format === 'jpeg' ? 'jpg' : format, original);
    const [first, second] = await Promise.all([
      getThumbnail(name, options),
      getThumbnail(name, options),
    ]);
    expect(second).toBe(first);
    expect(await sharp(first!).metadata()).toMatchObject({
      format: 'webp',
      width: 640,
      height: 320,
    });
    expect(await fs.readdir(options.dir)).toEqual([`${name}.webp`]);

    // The stored file is used from now on, and the original never changes
    await fs.writeFile(path.join(options.dir, `${name}.webp`), 'stored');
    expect(String(await getThumbnail(name, options))).toBe('stored');
    expect(await fs.readFile(path.join(options.uploadsDir, name))).toEqual(original);
  });

  it('turns photos the right way up and leaves out where they were taken', async () => {
    const photo = await noise(800, 400)
      .jpeg()
      .withExif({ IFD0: { Copyright: 'secret place' } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const small = (await getThumbnail(await add('jpg', photo), options))!;
    const { width, height, exif, orientation } = await sharp(small).metadata();
    expect({ width, height, exif, orientation }).toEqual({ width: 400, height: 800 });
  });

  it('keeps the original of animations, small files, and images that would only grow', async () => {
    const frames = await Promise.all([1, 2].map(() => noise(200, 200).png().toBuffer()));
    const animation = await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer();
    expect((await sharp(animation).metadata()).pages).toBe(2);
    const tiny = await sharp({
      create: { width: 900, height: 900, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const compact = await noise(400, 400).webp({ quality: 5 }).toBuffer();
    expect(compact.byteLength).toBeGreaterThan(20 * 1024);
    for (const name of [
      await add('gif', animation),
      await add('png', tiny),
      await add('webp', compact),
    ]) {
      expect(await getThumbnail(name, options), name).toBeNull();
      expect(await getThumbnail(name, options), name).toBeNull();
    }
  });

  it('refuses other formats, damaged files, and huge images', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><!--${'x'.repeat(30_000)}--></svg>`;
    const huge = await sharp({
      create: { width: 10_000, height: 5_001, channels: 3, background: 'red' },
    })
      .png({ compressionLevel: 1 })
      .toBuffer();
    expect(huge.byteLength).toBeGreaterThan(20 * 1024);
    const damaged = (await noise(1000, 500).png().toBuffer()).subarray(0, 50_000);
    for (const content of [svg, huge, damaged]) {
      expect(await getThumbnail(await add('png', content), options)).toBeNull();
    }
    expect(await getThumbnail(`${crypto.randomUUID()}.png`, options)).toBeNull();
    await expect(fs.readdir(options.dir)).rejects.toThrow('ENOENT');
  });

  it('makes more thumbnails than fit at the same time', async () => {
    const image = await noise(700, 100).png().toBuffer();
    const names = await Promise.all(Array.from({ length: 7 }, () => add('png', image)));
    const all = await Promise.all(names.map((name) => getThumbnail(name, options)));
    expect(all.every((small) => small !== null)).toBe(true);
  });
});

describe('cleanupThumbnails', () => {
  it('deletes only those whose image is gone', async () => {
    expect(await cleanupThumbnails(options)).toBe(0);
    const image = await noise(700, 100).png().toBuffer();
    const [kept, gone] = [await add('png', image), await add('png', image)];
    for (const name of [kept, gone]) await getThumbnail(name, options);
    await fs.rm(path.join(options.uploadsDir, gone));
    expect(await cleanupThumbnails(options)).toBe(1);
    expect(await fs.readdir(options.dir)).toEqual([`${kept}.webp`]);
  });
});

describe('thumbnailUrl', () => {
  const file = '11111111-1111-4111-8111-111111111111.png';

  it('only changes addresses of uploads', () => {
    for (const url of [`/api/uploads/${file}`, `/api/public/abc_-1/uploads/${file}`]) {
      expect(thumbnailUrl(url)).toBe(`${url}?thumbnail`);
    }
    for (const url of [
      `https://example.com/api/uploads/${file}`,
      `/api/uploads/${file}#x`,
      '/api/uploads/files/x.png',
    ]) {
      expect(thumbnailUrl(url)).toBe(url);
    }
  });
});
