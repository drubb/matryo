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
