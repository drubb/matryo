const HEADER_BYTES = 6;
const ENTRY_BYTES = 16;
const PNG_SIGNATURE = '89504e470d0a1a0a';

/** Tells whether the image data has the dimensions that the file's directory lists for it. */
function matchesDirectory(width: number, height: number, data: Buffer): boolean {
  if (data.length < 24) return false;
  if (data.subarray(0, 8).toString('hex') === PNG_SIGNATURE) {
    // The directory cannot express more than 256 pixels, so larger PNG images are listed as 256.
    const matches = (listed: number, actual: number) =>
      listed === actual || (listed === 256 && actual > 256);
    return matches(width, data.readUInt32BE(16)) && matches(height, data.readUInt32BE(20));
  }
  const isOldFormat = data.readUInt32LE(0) === 12;
  const actualWidth = isOldFormat ? data.readUInt16LE(4) : data.readInt32LE(4);
  const actualHeight = isOldFormat ? data.readUInt16LE(6) : data.readInt32LE(8);
  // Bitmaps in icons count the transparency mask as a second half of the height.
  return actualWidth === width && (actualHeight === height * 2 || actualHeight === height);
}

/**
 * Removes damaged images from an ICO file. Browsers pick one image by its listed size and draw
 * nothing if its data does not match, even when the file contains an intact one. The file is
 * returned unchanged if all images are fine, or if none would be left.
 */
export function repairIco(bytes: Uint8Array): Uint8Array {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = file.length >= HEADER_BYTES ? file.readUInt16LE(4) : 0;
  if (file.length < HEADER_BYTES + count * ENTRY_BYTES) return bytes;

  const intact: Array<{ entry: Buffer; data: Buffer }> = [];
  for (let i = 0; i < count; i++) {
    const start = HEADER_BYTES + i * ENTRY_BYTES;
    const entry = Buffer.from(file.subarray(start, start + ENTRY_BYTES));
    const size = entry.readUInt32LE(8);
    const offset = entry.readUInt32LE(12);
    if (offset + size > file.length) continue;
    const data = file.subarray(offset, offset + size);
    if (matchesDirectory(entry[0] || 256, entry[1] || 256, data)) intact.push({ entry, data });
  }
  if (intact.length === 0 || intact.length === count) return bytes;

  const header = Buffer.from(file.subarray(0, HEADER_BYTES));
  header.writeUInt16LE(intact.length, 4);
  let offset = HEADER_BYTES + intact.length * ENTRY_BYTES;
  for (const { entry, data } of intact) {
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
  }
  return Buffer.concat([header, ...intact.map((i) => i.entry), ...intact.map((i) => i.data)]);
}
