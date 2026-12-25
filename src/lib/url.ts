const TRACKING_PARAM_NAMES = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'yclid',
  'igshid',
  'ref_src',
  'ref_url',
  'spm',
  'mkt_tok',
  '_hsenc',
  '_hsmi',
  'hsctatracking',
  'vero_id',
  'vero_conv',
  'oly_enc_id',
  'oly_anon_id',
  's_kwcid',
  'epik',
  'sc_cid',
  'rb_clickid',
]);

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'youtu.be',
]);
const YOUTUBE_TRACKING_PARAMS = new Set(['si', 'feature']);

function isTrackingParam(name: string, host: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith('utm_') || TRACKING_PARAM_NAMES.has(lower)) return true;
  if (YOUTUBE_HOSTS.has(host) && YOUTUBE_TRACKING_PARAMS.has(lower)) return true;
  return false;
}

/**
 * Removes known tracking query parameters from an HTTP/HTTPS URL while
 * preserving functional parameters (such as `?id=1`, `?ref=dev`, `?v=...`).
 */
export function stripQueryParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return rawUrl.trim();
    }
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const keysToDelete: string[] = [];
    for (const key of u.searchParams.keys()) {
      if (isTrackingParam(key, host)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return rawUrl.trim();
  }
}

/** Extracts a YouTube video ID from common YouTube URL formats and returns a privacy-enhanced embed URL. */
export function extractYouTubeEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let videoId: string | null = null;

    if (host === 'youtu.be') {
      videoId = u.pathname.slice(1).split('/')[0] || null;
    } else if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (u.pathname === '/watch') {
        videoId = u.searchParams.get('v');
      } else if (
        u.pathname.startsWith('/embed/') ||
        u.pathname.startsWith('/shorts/') ||
        u.pathname.startsWith('/live/')
      ) {
        videoId = u.pathname.split('/')[2] || null;
      }
    }

    if (videoId && /^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
      return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`;
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

export function extractVimeoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'vimeo.com') {
      const m = u.pathname.match(/^\/(\d+)/);
      return m ? m[1] : null;
    }
    if (host === 'player.vimeo.com') {
      const m = u.pathname.match(/^\/video\/(\d+)/);
      return m ? m[1] : null;
    }
  } catch {
    // ignore
  }
  return null;
}

export function deriveEmbedUrl(rawUrl: string): string | null {
  const yt = extractYouTubeEmbedUrl(rawUrl);
  if (yt) return yt;
  const vimeoId = extractVimeoId(rawUrl);
  return vimeoId ? `https://player.vimeo.com/video/${vimeoId}` : null;
}
