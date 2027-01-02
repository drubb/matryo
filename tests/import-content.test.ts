import type { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseImportFile, splitText, summarizeImport } from '../src/lib/import-files.js';
import { ROOT_BOARD_ID, type Actor } from '../src/lib/server/access.js';
import {
  createEntry,
  getBoardDetail,
  getEntry,
  listArchivedEntries,
} from '../src/lib/server/boards.js';
import { listComments } from '../src/lib/server/comments.js';
import { importContent } from '../src/lib/server/import-content.js';
import { createLabel, listLabels } from '../src/lib/server/labels.js';
import { importSchema } from '../src/lib/server/schemas.js';
import { openTestDb } from './helpers.js';

const trello = {
  id: 'b1',
  name: 'Garden',
  desc: 'All about **plants**',
  lists: [
    { id: 'l2', name: 'Done', closed: false, pos: 200 },
    { id: 'l1', name: 'To do', closed: false, pos: 100 },
    { id: 'l3', name: 'Old', closed: true, pos: 300 },
  ],
  labels: [
    { id: 'g', name: '', color: 'green_dark' },
    { id: 'u', name: 'Urgent', color: 'red' },
    { id: 'n', name: 'No color', color: null },
  ],
  cards: [
    {
      id: 'c2',
      name: 'Second',
      desc: '',
      idList: 'l1',
      pos: 2,
      closed: false,
      idLabels: ['g', 'u', 'missing'],
      due: '2030-06-15T10:00:00.000Z',
      dueComplete: false,
      attachments: [
        { name: 'plan [1].pdf', url: 'https://trello.com/1/plan (1).pdf', isUpload: true },
        { name: 'Bad', url: 'javascript:alert(1)' },
      ],
    },
    {
      id: 'c1',
      name: 'First',
      desc: 'Text',
      idList: 'l1',
      pos: 1.5,
      idLabels: ['n'],
      due: '2020-06-15T10:00:00.000Z',
      dueComplete: true,
    },
    { id: 'c3', name: 'Archived', desc: '', idList: 'l2', pos: 1, closed: true },
    { id: 'c4', name: 'In archived list', desc: '', idList: 'l3', pos: 1 },
    { id: 'c5', name: 'https://www.example.com/page', desc: '', idList: 'l2', pos: 5 },
    { id: 'c6', name: `Long ${'word '.repeat(80)}end`, desc: 'Rest', idList: 'l2', pos: 6 },
  ],
  checklists: [
    {
      idCard: 'c1',
      name: 'Steps',
      pos: 1,
      checkItems: [
        { name: 'Water', state: 'incomplete', pos: 2 },
        { name: 'Dig', state: 'complete', pos: 1 },
      ],
    },
  ],
  actions: [
    {
      type: 'commentCard',
      date: '2024-02-02T10:00:00.000Z',
      data: { text: 'Newer', card: { id: 'c1' } },
      memberCreator: { fullName: 'Ann Example' },
    },
    { type: 'updateCard', date: '2024-02-01T10:00:00.000Z', data: { card: { id: 'c1' } } },
    {
      type: 'commentCard',
      date: '2024-01-01T10:00:00.000Z',
      data: { text: 'Older', card: { id: 'c1' } },
    },
  ],
};

const bookmarks = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks Menu</H1>
<DL><p>
    <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Bar &amp; more</H3>
    <DL><p>
        <DT><A HREF="https://example.com/?a=1&amp;b=2" ADD_DATE="1" ICON="data:image/png;base64,AA>BB">Tom &#39;n&#x27; <b>Jerry</b></A>
        <DD>A note &lt;here&gt;
        <DT><H3>Deep</H3>
        <DL><p>
            <DT><A HREF="https://www.youtube.com/watch?v=dQw4w9WgXcQ"></A>
        </DL><p>
        <DT><A HREF="https://after.example.org/">After the folder</A>
    </DL><p>
    <DT><H3>Empty</H3>
    <DL><p>
    </DL><p>
    <HR>
    <DT><A HREF="javascript:void(0)">Bookmarklet</A>
    <DT><A HREF="place:sort=8">Smart</A>
</DL>`;

let db: DatabaseSync;
let me: Actor;

beforeEach(() => {
  ({ db, me } = openTestDb());
});

const load = (file: string, skipExistingLinks = false) =>
  importContent(
    db,
    me,
    importSchema.parse({ ...parseImportFile(file).payload, skipExistingLinks }),
  );
const read = (id: string) => getEntry(db, me, id);

describe('import from Trello', () => {
  it('adds a board with everything Matryo knows', () => {
    const parsed = parseImportFile(JSON.stringify(trello));
    expect(parsed.leftOut).toEqual(['1 attached file, which became links to Trello']);
    expect(summarizeImport(parsed.payload)).toEqual({
      text: '2 columns, 5 cards, 1 link',
      links: 1,
    });
    const urgent = createLabel(db, me, { name: 'urgent', color: 'pink' });

    const { boardId, entries } = load(JSON.stringify(trello));
    expect(entries).toBe(6);
    const { board, columns } = getBoardDetail(db, me, boardId);
    expect(board).toMatchObject({ title: 'Garden', description: 'All about **plants**' });
    expect(columns.map((c) => [c.title, c.entries.map((e) => e.title.slice(0, 20))])).toEqual([
      ['To do', ['First', 'Second']],
      ['Done', ['example.com', 'Long word word word ']],
    ]);

    const [first, second] = columns[0].entries.map((e) => read(e.id));
    expect(first).toMatchObject({ dueDate: '2020-06-15', isDone: true });
    expect(first.description).toBe('Text\n\n### Steps\n\n- [x] Dig\n- [ ] Water');
    expect(second).toMatchObject({ dueDate: '2030-06-15', isDone: false });
    // The name of a list does not tell what it is used for
    expect(columns.some((c) => c.marksDone)).toBe(false);
    expect(second.description).toBe(
      '### Attachments\n\n- [plan \\[1\\].pdf](<https://trello.com/1/plan%20(1).pdf>)',
    );
    // An existing label with the same name is used and stays as it is
    const labels = new Map(listLabels(db, me).map((l) => [l.id, l]));
    expect(second.labelIds.map((id) => labels.get(id)!.name).toSorted()).toEqual([
      'Green',
      'urgent',
    ]);
    expect(labels.get(urgent.id)).toMatchObject({ color: 'pink', usageCount: 1 });
    expect(first.labelIds.map((id) => labels.get(id)!.color)).toEqual(['gray']);

    expect(listComments(db, me, first.id)).toMatchObject([
      {
        author: 'Trello (imported)',
        body: 'Older',
        createdAt: '2024-01-01 10:00:00',
        canEdit: false,
      },
      { author: 'Ann Example (imported)', body: 'Newer' },
    ]);

    const [link, long] = columns[1].entries.map((e) => read(e.id));
    expect(link).toMatchObject({ type: 'link', url: 'https://www.example.com/page' });
    expect(long.title).toHaveLength(200);
    expect(long.description).toBe(`Long ${'word '.repeat(80)}end\n\nRest`);
    expect(
      listArchivedEntries(db, me, boardId)
        .map((e) => e.title)
        .toSorted(),
    ).toEqual(['Archived', 'In archived list']);
  });

  it('keeps texts that are too long for one field', () => {
    const items = Array.from({ length: 2000 }, (_, i) => ({ name: `Item ${i} ${'x'.repeat(30)}` }));
    const { boardId } = load(
      JSON.stringify({
        name: 'Big',
        lists: [{ id: 'l', name: 'L' }],
        cards: [{ id: 'c', name: 'C', desc: '', idList: 'l' }],
        checklists: [{ idCard: 'c', name: 'Many', checkItems: items }],
        actions: [
          {
            type: 'commentCard',
            date: 'x',
            data: { text: 'word '.repeat(3000), card: { id: 'c' } },
          },
        ],
      }),
    );
    const { id } = getBoardDetail(db, me, boardId).columns[0].entries[0];
    const all = [read(id).description, ...listComments(db, me, id).map((c) => c.body)].join('\n');
    expect(all).toContain('Item 0 ');
    expect(all).toContain('Item 1999 ');
    expect(all.match(/Item \d+ x{30}/g)).toHaveLength(2000);
    expect(all.match(/word/g)).toHaveLength(3000);
    expect(splitText('aaaa bbbb cccc', 10)).toEqual(['aaaa bbbb', 'cccc']);
    expect(splitText('a'.repeat(25), 10).map((p) => p.length)).toEqual([10, 10, 5]);
  });

  it('turns a long description of the board into a card', () => {
    const desc = '# Welcome\n\nThis board has rules.';
    const { boardId } = load(JSON.stringify({ name: 'B', desc, lists: [], cards: [] }));
    const { board, columns } = getBoardDetail(db, me, boardId);
    expect(board.description).toBe('');
    expect(read(columns[0].entries[0].id)).toMatchObject({
      title: 'About this board',
      description: desc,
    });
  });

  it('copes with an empty board and strange values', () => {
    const strange = { id: 1, name: null, due: 'never', idLabels: 'x' };
    const file = { lists: [], cards: [strange, null, { id: 'c', name: 'Good', idList: 'gone' }] };
    const { boardId } = load(JSON.stringify(file));
    expect(getBoardDetail(db, me, boardId)).toMatchObject({
      board: { title: 'Trello board' },
      columns: [{ title: 'Cards', entries: [{ title: 'Untitled', dueDate: null }] }],
    });
    // Its list is missing, so it is in the archive
    expect(listArchivedEntries(db, me, boardId)).toMatchObject([{ title: 'Good' }]);
  });
});

describe('import of bookmarks', () => {
  it('turns folders into collections', () => {
    const parsed = parseImportFile(bookmarks);
    expect(parsed.leftOut).toEqual(['2 bookmarks without a web address']);
    expect(parsed.payload.board).toEqual({
      type: 'collection',
      title: 'Bookmarks Menu',
      description: '',
      entries: [
        {
          type: 'collection',
          title: 'Bar & more',
          description: '',
          entries: [
            {
              type: 'link',
              url: 'https://example.com/?a=1&b=2',
              title: "Tom 'n' Jerry",
              description: 'A note <here>',
            },
            {
              type: 'collection',
              title: 'Deep',
              description: '',
              entries: [
                {
                  type: 'link',
                  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
                  title: 'youtube.com',
                  description: '',
                },
              ],
            },
            {
              type: 'link',
              url: 'https://after.example.org/',
              title: 'After the folder',
              description: '',
            },
          ],
        },
      ],
    });
    const { boardId, entries } = load(bookmarks);
    expect(entries).toBe(5);
    const [bar] = getBoardDetail(db, me, boardId).columns[0].entries;
    const deep = getBoardDetail(db, me, bar.id).columns[0].entries[1];
    const [video] = getBoardDetail(db, me, deep.id).columns[0].entries;
    expect(video.embedUrl).toContain('youtube-nocookie.com/embed/');
  });

  it('leaves out links that exist, and folders that would be empty then', () => {
    const [home] = getBoardDetail(db, me, ROOT_BOARD_ID).columns;
    createEntry(db, me, home.id, {
      type: 'link',
      title: 'Known',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=x',
    });
    const { boardId, entries, skippedLinks } = load(bookmarks, true);
    expect({ entries, skippedLinks }).toEqual({ entries: 3, skippedLinks: 1 });
    const [bar] = getBoardDetail(db, me, boardId).columns[0].entries;
    expect(getBoardDetail(db, me, bar.id).columns[0].entries.map((e) => e.title)).toEqual([
      "Tom 'n' Jerry",
      'After the folder',
    ]);

    const before = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].entries.length;
    expect(() => load(bookmarks, true)).toThrow('all of these links already');
    expect(getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].entries).toHaveLength(before);
  });

  it('handles thousands of bookmarks', { timeout: 20_000 }, () => {
    const links = Array.from(
      { length: 10_000 },
      (_, i) =>
        `<DT><A HREF="https://example.com/${i}" ICON="data:${'A'.repeat(500)}">Page ${i}</A>`,
    );
    const { entries } = load(
      `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>${links.join('\n')}</DL>`,
      true,
    );
    expect(entries).toBe(10_000);
  });
});

it('explains files it cannot use', () => {
  expect(() => parseImportFile('hello')).toThrow('neither a Trello board nor');
  expect(() => parseImportFile('<!DOCTYPE html><html></html>')).toThrow('neither');
  expect(() => parseImportFile('{"cards": 1}')).toThrow('not an export of a Trello board');
  expect(() => parseImportFile('{"username": "ann", "boards": [{"name": "Garden"}]}')).toThrow(
    'export of your Trello account',
  );
  const otherApp = { title: 'Other', lists: [{ title: 'A' }], cards: [{ title: 'One' }, null] };
  expect(() => parseImportFile(JSON.stringify(otherApp))).toThrow(
    'not an export of a Trello board',
  );
  expect(parseImportFile('{"name": "Empty", "lists": [], "cards": []}').payload.board.title).toBe(
    'Empty',
  );
  expect(() => parseImportFile('null')).toThrow('not an export of a Trello board');
  expect(() => parseImportFile('{"version":1,"entries":[],"columns":[]}')).toThrow(
    'Import ZIP or JSON',
  );
  expect(() => parseImportFile('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL></DL>')).toThrow(
    'no bookmarks',
  );
});
