import type { Attachment } from 'svelte/attachments';

/**
 * Calls back when an image cannot be loaded, including failures from before hydration.
 * Use this instead of `onerror`: for server-rendered images Svelte would turn that into an inline
 * event handler, which the Content Security Policy blocks.
 */
export function onImageError(callback: () => void): Attachment<HTMLImageElement> {
  return (img) => {
    if (img.complete && img.currentSrc && img.naturalWidth === 0) callback();
    img.addEventListener('error', callback);
    return () => img.removeEventListener('error', callback);
  };
}

/** Returns true only if the image was drawn and every pixel is transparent. */
function isInvisible(img: HTMLImageElement): boolean {
  if (img.naturalWidth === 0) return false;
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return false;
    context.drawImage(img, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 8) return false;
    }
    return true;
  } catch {
    // The browser does not let us read images from other sites.
    return false;
  }
}

/** Calls back when an image loads but shows nothing, which browsers do not report as an error. */
export function onInvisibleImage(callback: () => void): Attachment<HTMLImageElement> {
  return (img) => {
    const check = () => {
      if (isInvisible(img)) callback();
    };
    if (img.complete) check();
    img.addEventListener('load', check);
    return () => img.removeEventListener('load', check);
  };
}
