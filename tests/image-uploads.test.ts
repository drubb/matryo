import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBoardDetail, createEntry } from '../src/lib/server/boards.js';
import { addImage, convertStoredImages } from '../src/lib/server/image-uploads.js';
import { convertImage } from '../src/lib/server/images.js';
import { registerUpload } from '../src/lib/server/upload-access.js';
import { ROOT_BOARD_ID } from '../src/lib/server/access.js';
import { openTestDb } from './helpers.js';

const GPS = { IFD0: { Copyright: 'secret place' }, IFD3: { GPSLatitude: '52/1 31/1 0/1' } };

const plain = (width: number, height: number, background = 'red') =>
  sharp({ create: { width, height, channels: 3, background } });
const noise = (width: number, height: number) =>
  sharp(crypto.randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });
const pixels = (image: Uint8Array) => sharp(image).removeAlpha().raw().toBuffer();

async function converted(bytes: Uint8Array, keepDetails = true): Promise<Uint8Array> {
  const result = await convertImage(bytes, { keepDetails });
  if (result.kind !== 'converted') throw new Error(result.kind);
  return result.bytes;
}

async function expectNoMetadata(image: Uint8Array) {
  const { exif, xmp, icc, iptc, orientation } = await sharp(image).metadata();
  expect({ exif, xmp, icc, iptc, orientation }).toEqual({});
  expect(Buffer.from(image).includes('secret')).toBe(false);
}

describe('convertImage', () => {
  it('turns photos the right way up, limits their size, and removes metadata', async () => {
    const photo = await plain(4000, 1000)
      .jpeg()
      .withExif(GPS)
      .withIccProfile('p3')
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const image = await converted(photo);
    expect(await sharp(image).metadata()).toMatchObject({
      format: 'webp',
      width: 640,
      height: 2560,
    });
    await expectNoMetadata(image);
  });

  it('keeps every pixel of screenshots, but not of preview images', async () => {
    const png = await noise(300, 200).withExif(GPS).png().toBuffer();
    const image = await converted(png);
    expect((await pixels(image)).equals(await pixels(png))).toBe(true);
    await expectNoMetadata(image);
    expect((await converted(png, false)).byteLength).toBeLessThan(image.byteLength / 2);

    const lossless = await noise(300, 200).withExif(GPS).webp({ lossless: true }).toBuffer();
    const again = await converted(lossless);
    expect((await pixels(again)).equals(await pixels(lossless))).toBe(true);
    await expectNoMetadata(again);
  });

  it('keeps animations moving', async () => {
    const frames = await Promise.all(
      ['red', 'lime', 'blue'].map((color) => plain(60, 40, color).png().toBuffer()),
    );
    const gif = await sharp(frames, { join: { animated: true } })
      .gif({ delay: [100, 200, 300], loop: 2 })
      .toBuffer();
    expect(await sharp(await converted(gif), { animated: true }).metadata()).toMatchObject({
      format: 'webp',
      pages: 3,
      pageHeight: 40,
      delay: [100, 200, 300],
      loop: 2,
    });

    // The library would only keep the first frame of an animated PNG
    const png = await plain(60, 40).png().toBuffer();
    const chunk = Buffer.from('\0\0\0\x08acTL\0\0\0\x01\0\0\0\0\0\0\0\0', 'latin1');
    const apng = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
    expect((await convertImage(apng, { keepDetails: true })).kind).toBe('kept');
  });

  it('leaves its own results alone and refuses what it cannot read', async () => {
    const image = await converted(await noise(300, 200).jpeg().toBuffer());
    const kind = async (bytes: Uint8Array) =>
      (await convertImage(bytes, { keepDetails: true })).kind;
    expect(await kind(image)).toBe('kept');
    expect(await kind(image.subarray(0, 2000))).toBe('unreadable');
    expect(await kind((await noise(300, 200).png().toBuffer()).subarray(0, 2000))).toBe(
      'unreadable',
    );
    expect(await kind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('unreadable');
    expect(await kind(await plain(13_001, 5000).png().toBuffer())).toBe('unreadable');
  });
});

describe('stored images', () => {
  let root: string;
  let dir: string;
  let db: DatabaseSync;
  let me: ReturnType<typeof openTestDb>['me'];

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'matryo-images-'));
    dir = path.join(root, 'uploads');
    await fs.mkdir(dir);
    ({ db, me } = openTestDb());
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(root, { recursive: true, force: true });
  });

  const read = (name: string) => fs.readFile(path.join(dir, name));
  async function store(ext: string, bytes: Uint8Array): Promise<string> {
    const name = `${crypto.randomUUID()}.${ext}`;
    await fs.writeFile(path.join(dir, name), bytes);
    registerUpload(db, name, me.id);
    return name;
  }

  it('are converted once, under the same name', async () => {
    const photo = await noise(300, 200).jpeg({ quality: 100 }).withExif(GPS).toBuffer();
    const shot = await noise(300, 200).png().toBuffer();
    const [jpg, png, preview, damaged, missing] = [
      await store('jpg', photo),
      await store('png', shot),
      await store('png', shot),
      await store('png', shot.subarray(0, 2000)),
      await store('png', shot),
    ];
    await fs.rm(path.join(dir, missing));
    createEntry(db, me, getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id, {
      type: 'link',
      title: 'Link',
      url: 'https://example.com/',
      previewImage: `/api/uploads/${preview}`,
    });
    const before = db.prepare('SELECT * FROM entries').all();

    expect(await convertStoredImages(db, dir)).toEqual({ converted: 3, unreadable: 1 });
    expect(db.prepare('SELECT * FROM entries').all()).toEqual(before);
    expect((await fs.readdir(dir)).toSorted()).toEqual([jpg, png, preview, damaged].toSorted());
    for (const name of [jpg, png, preview]) await expectNoMetadata(await read(name));
    expect((await pixels(await read(png))).equals(await pixels(shot))).toBe(true);
    expect((await read(preview)).byteLength).toBeLessThan((await read(png)).byteLength / 2);
    expect(await read(damaged)).toEqual(shot.subarray(0, 2000));

    // Nothing is left to do, except for the missing file once it is back
    expect(await convertStoredImages(db, dir)).toEqual({ converted: 0, unreadable: 0 });
    await fs.writeFile(path.join(dir, missing), shot);
    expect(await convertStoredImages(db, dir)).toEqual({ converted: 1, unreadable: 0 });
  });

  it('continue after an interruption and never lose a file', async () => {
    const shot = await noise(300, 200).png().toBuffer();
    const name = await store('png', shot);
    // A folder where the new content should go, so it cannot be written
    await fs.mkdir(path.join(dir, `${name}.tmp`));
    await expect(convertStoredImages(db, dir)).rejects.toThrow();
    expect(await read(name)).toEqual(shot);
    await fs.rmdir(path.join(dir, `${name}.tmp`));
    expect(await convertStoredImages(db, dir)).toMatchObject({ converted: 1 });

    // Stopped after the file was replaced, but before that was recorded
    const done = await read(name);
    db.exec('DELETE FROM converted_uploads');
    expect(await convertStoredImages(db, dir)).toMatchObject({ converted: 0 });
    expect(await read(name)).toEqual(done);
    expect(await fs.readdir(dir)).toEqual([name]);
  });

  it('need no more work when they were converted during the upload', async () => {
    const name = await addImage(db, me.id, await noise(300, 200).jpeg().toBuffer(), dir);
    expect(name).toMatch(/\.webp$/);
    expect(db.prepare('SELECT filename FROM converted_uploads').all()).toEqual([
      { filename: name },
    ]);
    expect(await addImage(db, me.id, Buffer.from('<svg/>'), dir)).toBeNull();
    expect(await fs.readdir(dir)).toEqual([name]);
  });
});
