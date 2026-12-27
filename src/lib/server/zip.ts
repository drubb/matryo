import { m } from '#lib/paraglide/messages.js';
import { createReadStream, createWriteStream } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { crc32, createInflateRaw, deflateRaw } from 'node:zlib';
import { DomainError } from './errors.js';

/**
 * Reads and writes ZIP files as far as exports need it. Files are stored as they are, since most
 * attached files and images are compressed already.
 */
const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_RECORD = 0x06054b50;
const ZIP64_END_RECORD = 0x06064b50;
const ZIP64_END_LOCATOR = 0x07064b50;
const STORED = 0;
const DEFLATED = 8;
const UTF8_NAMES = 0x0800;
/** From here on, numbers move to an extra field with more room (ZIP64). */
const MAX_32 = 0xffffffff;
const MAX_16 = 0xffff;

/** The list of all files, which has to fit into memory. */
const MAX_DIRECTORY_BYTES = 256 * 1024 * 1024;

const deflate = promisify(deflateRaw);

/** Content is either in memory or a file on the disk. */
export interface ZipItem {
  name: string;
  content: Buffer | { path: string };
}

interface Record {
  name: Buffer;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
}

function dosTime(date: Date): number {
  const time =
    (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day =
    ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  return day * 0x10000 + time;
}

/** The fields that both headers of a file have in common. */
function writeFields(header: Buffer, at: number, record: Record, time: number, version: number) {
  header.writeUInt16LE(version, at);
  header.writeUInt16LE(UTF8_NAMES, at + 2);
  header.writeUInt16LE(record.method, at + 4);
  header.writeUInt32LE(time, at + 6);
  header.writeUInt32LE(record.crc, at + 10);
  header.writeUInt32LE(record.compressed, at + 14);
  header.writeUInt32LE(record.size, at + 18);
  header.writeUInt16LE(record.name.length, at + 22);
}

function centralHeader(record: Record, time: number, limit: number): Buffer {
  const isFar = record.offset >= limit;
  const extra = Buffer.alloc(isFar ? 12 : 0);
  if (isFar) {
    extra.writeUInt16LE(1, 0);
    extra.writeUInt16LE(8, 2);
    extra.writeBigUInt64LE(BigInt(record.offset), 4);
  }
  const version = isFar ? 45 : 20;
  const header = Buffer.alloc(46);
  header.writeUInt32LE(CENTRAL_HEADER, 0);
  header.writeUInt16LE(version, 4);
  writeFields(header, 6, record, time, version);
  header.writeUInt16LE(extra.length, 30);
  header.writeUInt32LE(isFar ? MAX_32 : record.offset, 42);
  return Buffer.concat([header, record.name, extra]);
}

function endRecords(count: number, size: number, offset: number, limit: number): Buffer {
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_RECORD, 0);
  end.writeUInt16LE(Math.min(count, MAX_16), 8);
  end.writeUInt16LE(Math.min(count, MAX_16), 10);
  end.writeUInt32LE(Math.min(size, MAX_32), 12);
  end.writeUInt32LE(offset >= limit ? MAX_32 : offset, 16);
  if (count < MAX_16 && size < MAX_32 && offset < limit) return end;

  const end64 = Buffer.alloc(56);
  end64.writeUInt32LE(ZIP64_END_RECORD, 0);
  end64.writeBigUInt64LE(44n, 4);
  end64.writeUInt16LE(45, 12);
  end64.writeUInt16LE(45, 14);
  end64.writeBigUInt64LE(BigInt(count), 24);
  end64.writeBigUInt64LE(BigInt(count), 32);
  end64.writeBigUInt64LE(BigInt(size), 40);
  end64.writeBigUInt64LE(BigInt(offset), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(ZIP64_END_LOCATOR, 0);
  locator.writeBigUInt64LE(BigInt(offset + size), 8);
  locator.writeUInt32LE(1, 16);
  return Buffer.concat([end64, locator, end]);
}

async function checksum(path: string): Promise<{ crc: number; size: number }> {
  let crc = 0;
  let size = 0;
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    crc = crc32(chunk, crc);
    size += chunk.length;
  }
  return { crc, size };
}

/** Yields a ZIP file piece by piece, reading one file at a time. */
export async function* writeZip(
  items: Iterable<ZipItem> | AsyncIterable<ZipItem>,
  /** Only different in tests, which cannot create files of several gigabytes. */
  zip64From = MAX_32,
): AsyncGenerator<Buffer> {
  const time = dosTime(new Date());
  const records: Record[] = [];
  let offset = 0;
  for await (const { name, content } of items) {
    const record: Record = {
      name: Buffer.from(name),
      method: STORED,
      crc: 0,
      compressed: 0,
      size: 0,
      offset,
    };
    let data: Buffer | null = null;
    if (Buffer.isBuffer(content)) {
      data = await deflate(content);
      record.method = DEFLATED;
      record.crc = crc32(content);
      record.size = content.length;
      record.compressed = data.length;
    } else {
      const { crc, size } = await checksum(content.path);
      record.crc = crc;
      record.size = record.compressed = size;
    }
    if (record.size >= MAX_32) throw new Error(`"${name}" is too large for an export`);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL_HEADER, 0);
    writeFields(header, 4, record, time, 20);
    yield Buffer.concat([header, record.name]);
    if (data) yield data;
    else yield* createReadStream((content as { path: string }).path) as AsyncIterable<Buffer>;
    offset += header.length + record.name.length + record.compressed;
    records.push(record);
  }

  let size = 0;
  for (const record of records) {
    const header = centralHeader(record, time, zip64From);
    size += header.length;
    yield header;
  }
  yield endRecords(records.length, size, offset, zip64From);
}

const invalid = (reason: string = m.this_is_not_a_valid_zip_file()) => new DomainError(400, reason);

/** A ZIP file on the disk. Close it after use. */
export class ZipReader {
  #file: FileHandle;
  #path: string;
  #records = new Map<string, Omit<Record, 'name'>>();

  private constructor(path: string, file: FileHandle) {
    this.#path = path;
    this.#file = file;
  }

  static async open(path: string): Promise<ZipReader> {
    const reader = new ZipReader(path, await fs.open(path));
    try {
      await reader.#readDirectory();
      return reader;
    } catch (err) {
      await reader.close();
      // Reading past the end of a buffer
      throw err instanceof RangeError ? invalid() : err;
    }
  }

  close(): Promise<void> {
    return this.#file.close();
  }

  get names(): string[] {
    return [...this.#records.keys()];
  }

  has(name: string): boolean {
    return this.#records.has(name);
  }

  /** The size of a file as the ZIP file claims it. Reading it fails if it is larger. */
  sizeOf(name: string): number {
    return this.#records.get(name)!.size;
  }

  async #readAt(position: number, length: number): Promise<Buffer> {
    const { buffer, bytesRead } = await this.#file.read(Buffer.alloc(length), 0, length, position);
    if (bytesRead < length) throw invalid(m.this_zip_file_is_incomplete());
    return buffer;
  }

  async #readDirectory(): Promise<void> {
    const { size: total } = await this.#file.stat();
    const tailStart = Math.max(0, total - 22 - MAX_16);
    const tail = await this.#readAt(tailStart, total - tailStart);
    let end = tail.length - 22;
    while (end >= 0 && tail.readUInt32LE(end) !== END_RECORD) end--;
    if (end < 0) throw invalid();
    let size = tail.readUInt32LE(end + 12);
    let offset = tail.readUInt32LE(end + 16);
    let count = tail.readUInt16LE(end + 10);
    if (end >= 20 && tail.readUInt32LE(end - 20) === ZIP64_END_LOCATOR) {
      const end64 = await this.#readAt(Number(tail.readBigUInt64LE(end - 12)), 56);
      if (end64.readUInt32LE(0) !== ZIP64_END_RECORD) throw invalid();
      count = Number(end64.readBigUInt64LE(32));
      size = Number(end64.readBigUInt64LE(40));
      offset = Number(end64.readBigUInt64LE(48));
    }
    if (size > MAX_DIRECTORY_BYTES) throw invalid();
    if (offset + size > total) throw invalid(m.this_zip_file_is_incomplete());

    const directory = await this.#readAt(offset, size);
    let at = 0;
    for (let i = 0; i < count; i++) {
      if (directory.readUInt32LE(at) !== CENTRAL_HEADER) throw invalid();
      const nameLength = directory.readUInt16LE(at + 28);
      const extraLength = directory.readUInt16LE(at + 30);
      const extraAt = at + 46 + nameLength;
      const record = {
        method: directory.readUInt16LE(at + 10),
        crc: directory.readUInt32LE(at + 16),
        compressed: directory.readUInt32LE(at + 20),
        size: directory.readUInt32LE(at + 24),
        offset: directory.readUInt32LE(at + 42),
      };
      readZip64(record, directory.subarray(extraAt, extraAt + extraLength));
      const name = directory.toString('utf8', at + 46, extraAt).replaceAll('\\', '/');
      if (!name.endsWith('/')) this.#records.set(name, record);
      at = extraAt + extraLength + directory.readUInt16LE(at + 32);
    }
  }

  /** Yields the content of a file. Stops with an error as soon as it has more than `maxBytes`. */
  async *#content(name: string, maxBytes: number): AsyncGenerator<Buffer> {
    const record = this.#records.get(name);
    if (!record) throw invalid(m.name_is_missing_in_the_zip_file({ name }));
    if (record.method !== STORED && record.method !== DEFLATED) {
      throw invalid(m.name_is_compressed_in_a_way_that({ name }));
    }
    const header = await this.#readAt(record.offset, 30);
    if (header.readUInt32LE(0) !== LOCAL_HEADER) throw invalid();
    const start = record.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    let crc = 0;
    let size = 0;
    if (record.compressed > 0) {
      const raw = createReadStream(this.#path, { start, end: start + record.compressed - 1 });
      const inflate = record.method === DEFLATED ? createInflateRaw() : null;
      if (inflate) raw.on('error', (err) => inflate.destroy(err)).pipe(inflate);
      try {
        for await (const chunk of (inflate ?? raw) as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > maxBytes) throw invalid(m.name_is_too_large({ name }));
          crc = crc32(chunk, crc);
          yield chunk;
        }
      } catch (err) {
        const { code = '' } = err as NodeJS.ErrnoException;
        throw code.startsWith('Z_') ? invalid(m.name_is_damaged({ name })) : err;
      } finally {
        raw.destroy();
        inflate?.destroy();
      }
    }
    if (size !== record.size || crc !== record.crc) throw invalid(m.name_is_damaged({ name }));
  }

  async read(name: string, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of this.#content(name, maxBytes)) chunks.push(chunk);
    return Buffer.concat(chunks);
  }

  /** Writes a file to a new place on the disk. */
  async extract(name: string, target: string, maxBytes: number): Promise<void> {
    try {
      await pipeline(this.#content(name, maxBytes), createWriteStream(target, { flags: 'wx' }));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') await fs.rm(target, { force: true });
      throw err;
    }
  }
}

/** Replaces numbers that did not fit with those from the ZIP64 field, which are in this order. */
function readZip64(record: Omit<Record, 'name'>, extra: Buffer): void {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    let value = at + 4;
    for (const field of ['size', 'compressed', 'offset'] as const) {
      if (record[field] !== MAX_32) continue;
      record[field] = Number(extra.readBigUInt64LE(value));
      value += 8;
    }
    return;
  }
}
