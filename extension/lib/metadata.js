import { cleanMetaText, deriveEmbedUrl, hostnameOf, pickFirstImageUrl } from './url.js';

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
  const embedUrl = deriveEmbedUrl(targetUrl);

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
