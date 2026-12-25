/**
 * Removes query parameters from an HTTP/HTTPS URL.
 * Preserves YouTube's required `v` video ID parameter on `/watch` URLs so video links stay valid.
 */
export function stripQueryParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return rawUrl.trim();
    }
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const isYouTubeWatch =
      (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') &&
      u.pathname === '/watch';

    if (isYouTubeWatch) {
      const videoId = u.searchParams.get('v');
      u.search = '';
      if (videoId) u.searchParams.set('v', videoId);
    } else {
      u.search = '';
    }
    return u.toString();
  } catch {
    return rawUrl.trim();
  }
}
