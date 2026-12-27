/** What an app has sent from its share menu, prepared for the form. */
export interface SharedContent {
  type: 'link' | 'card';
  title: string;
  description: string;
  url: string;
}

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 10_000;
const URL_AT_END = /(?:^|\s)(https?:\/\/\S+)$/i;
const URL_AT_START = /^(https?:\/\/\S+)(?:\s|$)/i;

function trimUrl(url: string): string {
  const clean = url.replace(/[.,;:!?"'»”>\]]+$/, '');
  return clean.endsWith(')') && !clean.includes('(') ? clean.slice(0, -1) : clean;
}

function isWebAddress(value: string): boolean {
  return /^https?:$/.test(URL.parse(value)?.protocol ?? '');
}

/**
 * Finds out what was shared. Android has a field for addresses, but most apps send them at the end
 * of the text. One in the middle of a text is part of what somebody wrote, so that becomes a card.
 */
export function readSharedContent(params: URLSearchParams): SharedContent {
  let title = (params.get('title') ?? '').replace(/\s+/g, ' ').trim();
  let text = (params.get('text') ?? '').replace(/\r\n?/g, '\n').trim();
  let url = trimUrl((params.get('url') ?? '').trim());
  if (!isWebAddress(url)) {
    url = '';
    const match = URL_AT_END.exec(text) ?? URL_AT_START.exec(text);
    const found = match ? trimUrl(match[1]) : '';
    if (match && isWebAddress(found)) {
      url = found;
      text = text.replace(match[1], '').trim();
    } else if (!text && isWebAddress(title)) {
      url = title;
      title = '';
    }
  } else if (text === url) {
    text = '';
  }
  // "Name of the page: https://…" leaves a separator behind
  if (url) text = text.replace(/\s*[-–—:|]$/, '');
  if (title === url) title = '';

  if (!title && text) {
    const [first] = text.split('\n', 1);
    title = first.trim();
    if (title.length <= MAX_TITLE) text = text.slice(first.length).trim();
  }
  if (text === title) text = '';
  if (title.length > MAX_TITLE) {
    if (!text.includes(title)) text = [title, text].filter(Boolean).join('\n\n');
    title = `${title.slice(0, MAX_TITLE - 1).trimEnd()}…`;
  }
  const isEmpty = !title && !text;
  return {
    type: url || isEmpty ? 'link' : 'card',
    title,
    description: text.slice(0, MAX_DESCRIPTION),
    url,
  };
}

/** Where the last shared entry was saved. */
export interface ShareTarget {
  boardId: string;
  columnId: string;
}

const STORAGE_KEY = 'matryo:share-target';

export function readShareTarget(): ShareTarget | null {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as ShareTarget | null;
    return typeof value?.boardId === 'string' && typeof value.columnId === 'string' ? value : null;
  } catch {
    return null; // Storage can be turned off
  }
}

export function storeShareTarget(target: ShareTarget): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
  } catch {
    // Then the next one starts on Home
  }
}
