import { toIsoDate } from './due-date.js';
import type { LabelColor } from './label-colors.js';
import type { ImportEntryPayload, ImportPayload } from './types.js';
import { hostnameOf, safeHttpUrl } from './url.js';

/** The limits of the server for single entries. What is longer is spread over other fields. */
const MAX_TITLE = 200;
const MAX_COLUMN_TITLE = 120;
const MAX_LABEL = 40;
const MAX_DESCRIPTION = 50_000;
const MAX_COMMENT = 5000;
/** Up to here, a text fits into the header of a board. */
const MAX_SHORT_TEXT = 300;

export interface ParsedImport {
  source: 'trello' | 'bookmarks';
  payload: Omit<ImportPayload, 'skipExistingLinks'>;
  /** Things the file contains that have no place in Matryo, in words. */
  leftOut: string[];
}

/** Reads a file from another app. Throws an error with a message for the user. */
export function parseImportFile(text: string): ParsedImport {
  if (/^\s*(<!--[^]*?-->\s*)*<!DOCTYPE\s+NETSCAPE-Bookmark-file-1/i.test(text)) {
    return parseBookmarks(text);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('This is neither a Trello board nor a bookmarks file.');
  }
  if (isRecord(json) && Array.isArray(json.entries) && Array.isArray(json.columns)) {
    throw new Error('This is an export from Matryo. Use “Import JSON” for it.');
  }
  return parseTrelloBoard(json);
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const records = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const byPosition = (a: Json, b: Json) => (Number(a.pos) || 0) - (Number(b.pos) || 0);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function cut(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

/** Splits a text at line breaks or spaces where possible. */
export function splitText(value: string, max: number): string[] {
  const parts: string[] = [];
  let rest = value.trim();
  while (rest.length > max) {
    const part = rest.slice(0, max);
    const at = ['\n', ' '].map((c) => part.lastIndexOf(c)).find((i) => i > max / 2) ?? max;
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Fits a title and the parts of a text into an entry. Nothing gets lost if they are too long. */
function describe(
  fullTitle: string,
  fallback: string,
  blocks: string[],
): Pick<ImportEntryPayload, 'title' | 'description'> & { overflow: string[] } {
  const clean = fullTitle.replace(/\s+/g, ' ').trim() || fallback;
  const title = cut(clean, MAX_TITLE);
  const whole = [title === clean ? '' : clean, ...blocks].filter((b) => b.trim()).join('\n\n');
  if (whole.length <= MAX_DESCRIPTION) return { title, description: whole, overflow: [] };
  const [description] = splitText(whole, MAX_DESCRIPTION);
  const overflow = splitText(whole.trim().slice(description.length), MAX_COMMENT);
  return { title, description, overflow };
}

// --- Trello ---

const TRELLO_COLORS: Record<string, LabelColor> = {
  green: 'green',
  yellow: 'yellow',
  orange: 'orange',
  red: 'red',
  purple: 'purple',
  blue: 'blue',
  sky: 'sky',
  lime: 'lime',
  pink: 'pink',
  black: 'gray',
};

/** Trello stores a point in time, and Matryo a day. The time zone of the browser decides which. */
function localDay(value: unknown): string | null {
  const date = new Date(text(value));
  const year = date.getFullYear();
  return year >= 1000 && year <= 9999 ? toIsoDate(date) : null;
}

/** Characters that would end the text of a Markdown link. */
const escapeLinkText = (value: string) => value.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ');

function parseTrelloBoard(json: unknown): ParsedImport {
  if (!isRecord(json) || !Array.isArray(json.lists) || !Array.isArray(json.cards)) {
    throw new Error('This JSON file is not an export of a Trello board.');
  }
  const lists = records(json.lists).toSorted(byPosition);
  const open = lists.filter((l) => !l.closed);
  const columns = (open.length > 0 ? open : lists.slice(0, 1)).map((l) => ({
    id: text(l.id),
    title: cut(text(l.name).trim() || 'Untitled', MAX_COLUMN_TITLE),
    entries: [] as ImportEntryPayload[],
  }));
  if (columns.length === 0) columns.push({ id: '', title: 'Cards', entries: [] });
  const columnOf = new Map(columns.map((c) => [c.id, c]));

  const labels = new Map(
    records(json.labels).map((l) => {
      const color = text(l.color).replace(/_(dark|light)$/, '');
      const name = text(l.name).trim() || (color ? color[0].toUpperCase() + color.slice(1) : '');
      return [
        text(l.id),
        { name: cut(name || 'Label', MAX_LABEL), color: TRELLO_COLORS[color] ?? 'gray' },
      ];
    }),
  );
  const checklists = Map.groupBy(records(json.checklists).toSorted(byPosition), (c) =>
    text(c.idCard),
  );
  const comments = Map.groupBy(
    records(json.actions)
      .filter((a) => a.type === 'commentCard' && isRecord(a.data) && isRecord(a.data.card))
      .toSorted((a, b) => text(a.date).localeCompare(text(b.date))),
    (a) => text(((a.data as Json).card as Json).id),
  );

  let uploads = 0;
  for (const card of records(json.cards).toSorted(byPosition)) {
    const id = text(card.id);
    const column = columnOf.get(text(card.idList));
    const attachments = records(card.attachments).flatMap((a) => {
      const url = safeHttpUrl(a.url);
      if (!url) return [];
      if (a.isUpload) uploads++;
      return [`- [${escapeLinkText(text(a.name).trim() || url)}](<${url}>)`];
    });
    const due = localDay(card.due);
    const blocks = [
      text(card.desc),
      ...(checklists.get(id) ?? []).map((list) =>
        [
          `### ${text(list.name).replace(/\s+/g, ' ').trim() || 'Checklist'}\n`,
          ...records(list.checkItems)
            .toSorted(byPosition)
            .map(
              (item) =>
                `- [${item.state === 'complete' ? 'x' : ' '}] ${text(item.name).replace(/\s+/g, ' ').trim()}`,
            ),
        ].join('\n'),
      ),
      attachments.length > 0 ? `### Attachments\n\n${attachments.join('\n')}` : '',
      // Matryo would show it as overdue
      due && card.dueComplete ? `Was due on ${due} and is done` : '',
    ];
    // Trello shows a card whose name is an address as a link
    const url = /^https?:\/\/\S+$/i.test(text(card.name).trim()) ? safeHttpUrl(card.name) : null;
    const { overflow, ...texts } = describe(
      url ? hostnameOf(url) : text(card.name),
      'Untitled',
      blocks,
    );
    (column ?? columns[0]).entries.push({
      type: url ? 'link' : 'card',
      ...texts,
      ...(url ? { url } : {}),
      dueDate: card.dueComplete ? null : due,
      // Without its list, a card is only still there because the list was archived
      archived: Boolean(card.closed) || !column || Boolean(listOf(lists, card)?.closed),
      labels: (Array.isArray(card.idLabels) ? card.idLabels : []).flatMap((labelId) => {
        const label = labels.get(text(labelId));
        return label ? [label] : [];
      }),
      comments: [
        ...overflow.map((body) => ({ body, author: null, createdAt: null })),
        ...(comments.get(id) ?? []).flatMap((action) => {
          const author = isRecord(action.memberCreator) ? text(action.memberCreator.fullName) : '';
          const date = new Date(text(action.date));
          return splitText(text((action.data as Json).text), MAX_COMMENT).map((body) => ({
            body,
            author: cut(author.trim() || 'Trello', 80),
            createdAt: Number.isNaN(date.getTime()) ? null : date.toISOString(),
          }));
        }),
      ],
    });
  }

  // Matryo shows the description of a board above its columns, where a long one takes their place
  const about = text(json.desc).trim();
  const isShort = about.length <= MAX_SHORT_TEXT && !about.includes('\n');
  if (!isShort) {
    const { overflow, ...texts } = describe('About this board', '', [about]);
    columns[0].entries.unshift({
      type: 'card',
      ...texts,
      comments: overflow.map((body) => ({ body, author: null, createdAt: null })),
    });
  }
  const { title, description } = describe(text(json.name), 'Trello board', isShort ? [about] : []);
  return {
    source: 'trello',
    payload: {
      board: {
        type: 'board',
        title,
        description,
        columns: columns.map(({ title, entries }) => ({ title, entries })),
      },
    },
    leftOut:
      uploads > 0 ? [`${count(uploads, 'attached file')}, which became links to Trello`] : [],
  };
}

function listOf(lists: Json[], card: Json): Json | undefined {
  return lists.find((l) => l.id === card.idList);
}

// --- Bookmarks ---

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w{2,8});/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const plainText = (html: string) =>
  decodeEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Reads the file format that all browsers export. It looks like HTML, but its tags are never
 * closed properly, so this goes through the tags that matter instead of building a document.
 */
function parseBookmarks(html: string): ParsedImport {
  interface Folder {
    title: string;
    entries: ImportEntryPayload[];
  }
  const root: Folder = { title: 'Bookmarks', entries: [] };
  const open: Folder[] = [root];
  let nextFolder: Folder | null = null;
  let last: ImportEntryPayload | null = null;
  let links = 0;
  let otherAddresses = 0;

  const close = (folder: Folder, parent: Folder) => {
    if (folder.entries.length === 0) return;
    const { title, description } = describe(folder.title, 'Untitled', []);
    parent.entries.push({ type: 'collection', title, description, entries: folder.entries });
  };

  const TOKEN =
    /<(h1|h3|a)\b((?:"[^"]*"|'[^']*'|[^"'>])*)>([^]*?)<\/\1\s*>|<dd>([^<]*)|<(\/?)dl\b[^>]*>/gi;
  for (const [, tag, attributes, content, note, slash] of html.matchAll(TOKEN)) {
    const name = tag?.toLowerCase();
    if (name === 'h1') {
      root.title = plainText(content) || root.title;
    } else if (name === 'h3') {
      nextFolder = { title: plainText(content), entries: [] };
      last = null;
    } else if (name === 'a') {
      const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
      const url = safeHttpUrl(decodeEntities(href?.[1] ?? href?.[2] ?? ''));
      last = null;
      if (!url) {
        otherAddresses++;
        continue;
      }
      last = { type: 'link', url, ...describeLink(plainText(content), url) };
      open.at(-1)!.entries.push(last);
      links++;
    } else if (note !== undefined) {
      const text = plainText(note);
      if (last && text) {
        last.description = [last.description, text.slice(0, 10_000)].filter(Boolean).join('\n\n');
      }
      last = null;
    } else if (slash) {
      if (open.length > 1) {
        const folder = open.pop()!;
        close(folder, open.at(-1)!);
      }
    } else if (nextFolder) {
      open.push(nextFolder);
      nextFolder = null;
    }
  }
  // Files that end too early
  while (open.length > 1) {
    const folder = open.pop()!;
    close(folder, open.at(-1)!);
  }
  if (links === 0) throw new Error('This file contains no bookmarks for web pages.');

  const { title, description } = describe(root.title, 'Bookmarks', []);
  return {
    source: 'bookmarks',
    payload: { board: { type: 'collection', title, description, entries: root.entries } },
    leftOut:
      otherAddresses > 0 ? [count(otherAddresses, 'bookmark') + ' without a web address'] : [],
  };
}

function describeLink(name: string, url: string) {
  const { title, description } = describe(name, hostnameOf(url), []);
  return { title, description };
}

/** Describes what would be imported, for the question before it. */
export function summarizeImport({ board }: ParsedImport['payload']): {
  text: string;
  links: number;
} {
  const totals = { card: 0, link: 0, collection: 0 };
  const visit = (entries: ImportEntryPayload[]) => {
    for (const entry of entries) {
      totals[entry.type]++;
      if (entry.entries) visit(entry.entries);
    }
  };
  const columns = board.columns ?? [];
  for (const column of columns) visit(column.entries);
  visit(board.entries ?? []);
  const parts = [
    [columns.length, 'column'],
    [totals.card, 'card'],
    [totals.link, 'link'],
    [totals.collection, 'collection'],
  ] as const;
  const text = parts
    .filter(([n]) => n > 0)
    .map(([n, word]) => count(n, word))
    .join(', ');
  return { text, links: totals.link };
}
