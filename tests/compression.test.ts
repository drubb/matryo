import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { compressResponse } from '../src/lib/server/compression.js';

const TEXT = JSON.stringify({ text: 'nested boards '.repeat(500) });

const accepting = (encodings?: string) =>
  new Request('http://localhost/', {
    headers: encodings === undefined ? {} : { 'Accept-Encoding': encodings },
  });

function answer(body: BodyInit = TEXT, headers: Record<string, string> = {}): Response {
  const res = new Response(body, { headers: { 'Content-Type': 'application/json', ...headers } });
  if (typeof body === 'string') res.headers.set('Content-Length', String(body.length));
  return res;
}

const bytesOf = async (res: Response) => Buffer.from(await res.arrayBuffer());

describe('compressResponse', () => {
  it.each([
    ['gzip, deflate, br, zstd', 'br', zlib.brotliDecompressSync],
    ['gzip, br;q=0', 'gzip', zlib.gunzipSync],
    ['GZIP;q=0.5', 'gzip', zlib.gunzipSync],
  ])('answers "%s" with %s', async (accepted, encoding, decompress) => {
    const res = await compressResponse(accepting(accepted), answer());
    const bytes = await bytesOf(res);
    expect(res.headers.get('content-encoding')).toBe(encoding);
    expect(res.headers.get('vary')).toBe('Accept-Encoding');
    expect(res.headers.get('content-length')).toBe(String(bytes.length));
    expect(bytes.length).toBeLessThan(TEXT.length / 10);
    expect(decompress(bytes).toString()).toBe(TEXT);
  });

  it.each([undefined, '', 'identity', 'br;q=0, gzip;q=0.0'])(
    'sends the text as it is for "%s", but tells caches about it',
    async (accepted) => {
      const res = await compressResponse(accepting(accepted), answer());
      expect(res.headers.get('content-encoding')).toBeNull();
      expect(res.headers.get('vary')).toBe('Accept-Encoding');
      expect(await res.text()).toBe(TEXT);
    },
  );

  it('keeps the status and all cookies', async () => {
    const original = new Response(TEXT, {
      status: 404,
      headers: { 'Content-Type': 'text/html', 'Content-Length': String(TEXT.length) },
    });
    original.headers.append('Set-Cookie', 'a=1');
    original.headers.append('Set-Cookie', 'b=2');
    const res = await compressResponse(accepting('br'), original);
    expect(res.status).toBe(404);
    expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
  });

  it('leaves streams, images, small and compressed answers alone', async () => {
    const stream = new Response(TEXT).body!;
    for (const res of [
      answer(stream, { 'Content-Type': 'text/event-stream' }),
      answer(new Response(TEXT).body!),
      answer(TEXT, { 'Content-Type': 'image/png' }),
      answer('{"ok":true}'),
      answer(TEXT, { 'Content-Encoding': 'gzip' }),
      new Response(null, { status: 304 }),
    ]) {
      expect(await compressResponse(accepting('br'), res)).toBe(res);
    }
  });
});
