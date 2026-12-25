export function safeHttpUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = base ? new URL(value.trim(), base) : new URL(value.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

export function extractYouTubeEmbedUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let vid = null;
    if (host === 'youtu.be') {
      vid = u.pathname.slice(1).split('/')[0] || null;
    } else if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (u.pathname === '/watch') {
        vid = u.searchParams.get('v');
      } else if (
        u.pathname.startsWith('/embed/') ||
        u.pathname.startsWith('/shorts/') ||
        u.pathname.startsWith('/live/')
      ) {
        vid = u.pathname.split('/')[2] || null;
      }
    }
    if (vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
      return `https://www.youtube-nocookie.com/embed/${vid}?rel=0`;
    }
  } catch {
    // ignore
  }
  return null;
}

export function extractVimeoId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'vimeo.com') return u.pathname.match(/^\/(\d+)/)?.[1] || null;
    if (host === 'player.vimeo.com') return u.pathname.match(/^\/video\/(\d+)/)?.[1] || null;
  } catch {
    // ignore
  }
  return null;
}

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

function isTrackingParam(name, host) {
  const lower = name.toLowerCase();
  if (lower.startsWith('utm_') || TRACKING_PARAM_NAMES.has(lower)) return true;
  if (YOUTUBE_HOSTS.has(host) && YOUTUBE_TRACKING_PARAMS.has(lower)) return true;
  return false;
}

export function stripQueryParams(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return rawUrl.trim();
    }
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const keysToDelete = [];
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

export function hostnameOf(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function cleanMetaText(value) {
  if (!value || !value.includes('||')) return (value || '').trim();
  const parts = value
    .split('||')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[0] || '';
}

function pickFirstImageUrl(raw, base) {
  if (!raw) return null;
  const candidates = raw
    .split('||')
    .map((p) => safeHttpUrl(p, base))
    .filter(Boolean);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const withExt = candidates.find((u) => {
    try {
      return /\.(jpe?g|png|webp|gif|avif|svg)$/i.test(new URL(u).pathname);
    } catch {
      return false;
    }
  });
  if (withExt) return withExt;

  const nonRoot = candidates.find((u) => {
    try {
      return new URL(u).pathname.length > 1;
    } catch {
      return false;
    }
  });
  return nonRoot || candidates[0];
}

export function parseOpenGraphHtml(targetUrl, html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const getMeta = (selectors) => {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const val = el?.getAttribute('content')?.trim();
      if (val) return val;
    }
    return '';
  };

  const host = hostnameOf(targetUrl);
  const title = cleanMetaText(
    getMeta(['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
      doc.title?.trim() ||
      host,
  ).slice(0, 200);

  const description = cleanMetaText(
    getMeta([
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
      'meta[name="description"]',
    ]),
  ).slice(0, 10000);

  const siteName =
    cleanMetaText(getMeta(['meta[property="og:site_name"]']) || host).slice(0, 120) || null;
  const rawImg = getMeta([
    'meta[property="og:image:secure_url"]',
    'meta[property="og:image"]',
    'meta[name="twitter:image"]',
  ]);
  const previewImage = pickFirstImageUrl(rawImg, targetUrl);
  const vimeoId = extractVimeoId(targetUrl);
  const embedUrl =
    extractYouTubeEmbedUrl(targetUrl) ||
    (vimeoId ? `https://player.vimeo.com/video/${vimeoId}` : null);

  return {
    url: targetUrl,
    title,
    description,
    previewImage,
    siteName,
    embedUrl,
  };
}

/**
 * Self-contained DOM extractor executed inside a tab via chrome.scripting.executeScript.
 * Must not reference any outer variables.
 */
export function extractMetaFromActiveDom() {
  const getMeta = (selectors) => {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const val = el?.getAttribute('content')?.trim();
      if (val) return val;
    }
    return '';
  };

  const cleanText = (val) => {
    if (!val || !val.includes('||')) return (val || '').trim();
    const parts = val
      .split('||')
      .map((p) => p.trim())
      .filter(Boolean);
    return parts[0] || '';
  };

  const rawUrl = location.href;
  const host = (() => {
    try {
      return new URL(rawUrl).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  })();

  const rawImage = getMeta([
    'meta[property="og:image:secure_url"]',
    'meta[property="og:image"]',
    'meta[name="twitter:image"]',
  ]);
  let previewImage = null;
  if (rawImage) {
    const candidates = [];
    for (const part of rawImage.split('||')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      try {
        const resolved = new URL(trimmed, rawUrl);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          candidates.push(resolved.toString());
        }
      } catch {
        // skip invalid
      }
    }
    previewImage =
      candidates.find((u) => {
        try {
          return /\.(jpe?g|png|webp|gif|avif|svg)$/i.test(new URL(u).pathname);
        } catch {
          return false;
        }
      }) ||
      candidates.find((u) => {
        try {
          return new URL(u).pathname.length > 1;
        } catch {
          return false;
        }
      }) ||
      candidates[0] ||
      null;
  }

  return {
    url: rawUrl,
    title: cleanText(
      getMeta(['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
        document.title?.trim() ||
        host,
    ).slice(0, 200),
    description: cleanText(
      getMeta([
        'meta[property="og:description"]',
        'meta[name="twitter:description"]',
        'meta[name="description"]',
      ]),
    ).slice(0, 10000),
    siteName: cleanText(getMeta(['meta[property="og:site_name"]']) || host).slice(0, 120) || null,
    previewImage,
  };
}
