const UPLOAD_PATH_RE = /^\/api\/(?:public\/[^/?#]+\/)?uploads\/[0-9a-f-]{36}\.[a-z]+$/i;

/** Address of the small version of an uploaded image. Images on other sites stay as they are. */
export function thumbnailUrl(url: string): string {
  return UPLOAD_PATH_RE.test(url) ? `${url}?thumbnail` : url;
}
