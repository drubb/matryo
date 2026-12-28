export const UPLOAD_FILENAME_RE = /^[0-9a-f-]{36}\.(png|jpg|webp|gif|avif)$/i;
const UPLOAD_REF_RE = /\/api\/uploads\/([0-9a-f-]{36}\.(?:png|jpg|webp|gif|avif))/gi;

/** Lists the uploaded files a text refers to, in lower case. */
export function uploadNamesIn(...texts: Array<string | null | undefined>): Set<string> {
  const names = new Set<string>();
  for (const text of texts) {
    for (const match of (text ?? '').matchAll(UPLOAD_REF_RE)) names.add(match[1].toLowerCase());
  }
  return names;
}

/** Points references at another address that serves the same files. */
export function moveUploadRefs(text: string, base: string): string {
  return text.replace(UPLOAD_REF_RE, (_ref, name: string) => `${base}/${name}`);
}

/** Points references at renamed files. */
export function renameUploadRefs(text: string, names: ReadonlyMap<string, string>): string {
  return text.replace(UPLOAD_REF_RE, (ref, name: string) => {
    const next = names.get(name.toLowerCase());
    return next ? `/api/uploads/${next}` : ref;
  });
}
