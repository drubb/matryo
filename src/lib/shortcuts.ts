export type Shortcut = 'search' | 'new-entry' | 'filter' | 'select' | 'help';

const SINGLE_KEYS: Record<string, Shortcut> = {
  '/': 'search',
  n: 'new-entry',
  f: 'filter',
  x: 'select',
  '?': 'help',
};

type KeyInput = Pick<
  KeyboardEvent,
  | 'key'
  | 'ctrlKey'
  | 'metaKey'
  | 'altKey'
  | 'shiftKey'
  | 'repeat'
  | 'isComposing'
  | 'defaultPrevented'
>;

/** Finds out which shortcut the keys stand for, without looking at what is on the page. */
export function shortcutFor(
  e: KeyInput,
  { singleKeys, isTyping }: { singleKeys: boolean; isTyping: boolean },
): Shortcut | null {
  if (e.repeat || e.isComposing || e.defaultPrevented) return null;
  if (e.ctrlKey !== e.metaKey) {
    return e.key.toLowerCase() === 'k' && !e.altKey && !e.shiftKey ? 'search' : null;
  }
  if (!singleKeys || isTyping || e.ctrlKey || e.altKey) return null;
  // Letters need no Shift, but on many keyboards the other two characters do.
  const isLetter = /^[a-z]$/i.test(e.key);
  if (isLetter && e.shiftKey) return null;
  return SINGLE_KEYS[e.key.toLowerCase()] ?? null;
}

/** Reads a shortcut from a key event, unless a dialog or menu is open that it would reach around. */
export function readShortcut(e: KeyboardEvent, singleKeys: boolean): Shortcut | null {
  const target = e.target instanceof Element ? e.target : null;
  const isTyping = target?.closest('input, textarea, select, [contenteditable]') != null;
  const shortcut = shortcutFor(e, { singleKeys, isTyping });
  return shortcut && !document.querySelector('dialog[open], :popover-open') ? shortcut : null;
}
