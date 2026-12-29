import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** Smaller answers fit into one or two packets anyway. */
const MIN_BYTES = 1024;
/** The default of 11 is made for files that are compressed once, and takes far too long here. */
const BROTLI_QUALITY = 4;
const COMPRESSIBLE = /^(?:text\/html|application\/json)\b/;

/** Reads `Accept-Encoding`. Brotli wins if the browser accepts both. */
function chooseEncoding(accepted: string): 'br' | 'gzip' | null {
  const names = accepted
    .toLowerCase()
    .split(',')
    .map((part) => part.split(';').map((s) => s.trim()))
    .filter(([, quality]) => !/^q=0(?:\.0*)?$/.test(quality ?? ''))
    .map(([name]) => name);
  if (names.includes('br')) return 'br';
  return names.includes('gzip') ? 'gzip' : null;
}

/**
 * Compresses pages and JSON. The adapter only does that for the files of the build. Streams have no
 * `Content-Length` and stay as they are, since live updates must not wait for more data.
 */
export async function compressResponse(request: Request, response: Response): Promise<Response> {
  const { headers } = response;
  if (
    !response.body ||
    headers.has('Content-Encoding') ||
    !COMPRESSIBLE.test(headers.get('Content-Type') ?? '') ||
    Number(headers.get('Content-Length') ?? 0) < MIN_BYTES
  ) {
    return response;
  }

  const varied = new Headers(headers);
  varied.append('Vary', 'Accept-Encoding');
  const init = { status: response.status, statusText: response.statusText, headers: varied };
  const encoding = chooseEncoding(request.headers.get('Accept-Encoding') ?? '');
  if (!encoding) return new Response(response.body, init);

  const content = await response.arrayBuffer();
  const compressed =
    encoding === 'br'
      ? await brotli(content, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: content.byteLength,
          },
        })
      : await gzip(content);
  varied.set('Content-Encoding', encoding);
  varied.set('Content-Length', String(compressed.byteLength));
  return new Response(new Uint8Array(compressed), init);
}
