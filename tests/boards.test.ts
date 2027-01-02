import { describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, migrateAndSeed } from '../src/lib/server/db.js';
import { ROOT_BOARD_ID, VISIBLE_BOARDS, visibleBoardsParams } from '../src/lib/server/access.js';
import { openTestDb, UNDO_V22 } from './helpers.js';
import {
  convertContainer,
  createEntry,
  deleteEntry,
  DomainError,
  getBoardDetail,
  getBoardTree,
  getEntryCascadeStats,
  updateEntry,
} from '../src/lib/server/boards.js';
import {
  createColumn,
  deleteColumn,
  getColumnCascadeStats,
  updateColumn,
} from '../src/lib/server/columns.js';
import { listFavorites } from '../src/lib/server/favorites.js';
import { searchEntries } from '../src/lib/server/search.js';
import { exportWorkspace, importWorkspace } from '../src/lib/server/export.js';
import { filterBoardTree } from '../src/lib/sidebar-filter.js';
import {
  createTemplateFromBoard,
  deleteTemplate,
  listTemplates,
} from '../src/lib/server/templates.js';

describe('nested kanban boards', () => {
  it('seeds the root board with default columns and auto-seeds sub-boards', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);

    expect(root.board.id).toBe('root');
    expect(root.board.title).toBe('Home');
    expect(root.columns.map((c) => c.title)).toEqual(['To Do', 'In Progress', 'Done']);
    expect(root.breadcrumbs).toEqual([{ id: 'root', title: 'Home', kind: 'board' }]);

    const project = createEntry(db, me, root.columns[0].id, {
      type: 'board',
      title: 'Project Alpha',
      description: 'Nested workspace',
    });

    const projectDetail = getBoardDetail(db, me, project.id);
    expect(projectDetail.columns.map((c) => c.title)).toEqual(['To Do', 'In Progress', 'Done']);
    expect(projectDetail.breadcrumbs).toEqual([
      { id: 'root', title: 'Home', kind: 'board' },
      { id: root.columns[0].id, title: 'To Do', kind: 'column', boardId: 'root' },
      { id: project.id, title: 'Project Alpha', kind: 'board' },
    ]);

    const tree = getBoardTree(db, me);
    expect(tree).toHaveLength(1);
    expect(tree[0].columns.map((c) => c.title)).toEqual(['To Do', 'In Progress', 'Done']);
    expect(tree[0].columns[0].boards.map((n) => n.title)).toEqual(['Project Alpha']);
    expect(tree[0].columns[0].boards[0].columns.map((c) => c.title)).toEqual([
      'To Do',
      'In Progress',
      'Done',
    ]);
  });

  it('tracks child summary counts, reorders entries, and moves entries across boards', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const todoCol = root.columns[0].id;
    const doingCol = root.columns[1].id;

    const boardEntry = createEntry(db, me, todoCol, { type: 'board', title: 'Sprint 1' });
    const cardA = createEntry(db, me, todoCol, { type: 'card', title: 'Card A' });
    const cardB = createEntry(db, me, todoCol, { type: 'card', title: 'Card B' });

    // Reorder Card B to index 0
    updateEntry(db, me, cardB.id, { columnId: todoCol, position: 0 });
    let refreshed = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(refreshed.columns[0].entries.map((e) => e.id)).toEqual([
      cardB.id,
      boardEntry.id,
      cardA.id,
    ]);

    // Move Card A into Doing column
    updateEntry(db, me, cardA.id, { columnId: doingCol, position: 0 });
    refreshed = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(refreshed.columns[1].entries.map((e) => e.id)).toEqual([cardA.id]);

    // Drop Card B directly into Sprint 1 sub-board
    updateEntry(db, me, cardB.id, { targetBoardId: boardEntry.id });
    refreshed = getBoardDetail(db, me, ROOT_BOARD_ID);
    const updatedBoardTile = refreshed.columns[0].entries.find((e) => e.id === boardEntry.id)!;
    expect(updatedBoardTile.cardCount).toBe(1);
    expect(updatedBoardTile.boardCount).toBe(0);

    const sprintDetail = getBoardDetail(db, me, boardEntry.id);
    expect(sprintDetail.columns[0].entries.map((e) => e.id)).toEqual([cardB.id]);
  });

  it('prevents cycles when moving a board into itself or its descendants', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);

    const parent = createEntry(db, me, root.columns[0].id, { type: 'board', title: 'Parent' });
    const parentDetail = getBoardDetail(db, me, parent.id);
    const child = createEntry(db, me, parentDetail.columns[0].id, {
      type: 'board',
      title: 'Child',
    });
    const childDetail = getBoardDetail(db, me, child.id);
    const grandchild = createEntry(db, me, childDetail.columns[0].id, {
      type: 'board',
      title: 'Grandchild',
    });

    // Moving parent into itself
    expect(() => updateEntry(db, me, parent.id, { targetBoardId: parent.id })).toThrow(DomainError);

    // Moving parent into grandchild
    expect(() => updateEntry(db, me, parent.id, { targetBoardId: grandchild.id })).toThrow(
      DomainError,
    );

    // Moving parent into child's column directly
    expect(() => updateEntry(db, me, parent.id, { columnId: childDetail.columns[0].id })).toThrow(
      DomainError,
    );

    // Root board cannot be moved or deleted
    expect(() => updateEntry(db, me, ROOT_BOARD_ID, { targetBoardId: child.id })).toThrow(
      DomainError,
    );
    expect(() => deleteEntry(db, me, ROOT_BOARD_ID)).toThrow(DomainError);
  });

  it('handles column CRUD, reordering, cascade stats, and cascade deletion', () => {
    const { db, me } = openTestDb();

    const backlog = createColumn(db, me, ROOT_BOARD_ID, 'Backlog');
    updateColumn(db, me, backlog.id, { title: 'Icebox', position: 0 });
    let refreshed = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(refreshed.columns.map((c) => c.title)).toEqual([
      'Icebox',
      'To Do',
      'In Progress',
      'Done',
    ]);

    const sub = createEntry(db, me, backlog.id, { type: 'board', title: 'Sub' });
    const subDetail = getBoardDetail(db, me, sub.id);
    createEntry(db, me, subDetail.columns[0].id, { type: 'card', title: 'Nested Card 1' });
    createEntry(db, me, subDetail.columns[1].id, { type: 'card', title: 'Nested Card 2' });
    createEntry(db, me, backlog.id, { type: 'card', title: 'Direct Card' });

    expect(getEntryCascadeStats(db, me, sub.id)).toEqual({ cards: 2, boards: 0 });
    expect(getColumnCascadeStats(db, me, backlog.id)).toEqual({ cards: 3, boards: 1 });

    deleteColumn(db, me, backlog.id);
    refreshed = getBoardDetail(db, me, ROOT_BOARD_ID);
    expect(refreshed.columns.map((c) => c.position)).toEqual([0, 1, 2]);
    expect(() => getBoardDetail(db, me, sub.id)).toThrow(DomainError);
  });

  it('rejects dropping an entry into a board with zero columns', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const sub = createEntry(db, me, root.columns[0].id, { type: 'board', title: 'Empty Board' });
    const card = createEntry(db, me, root.columns[0].id, { type: 'card', title: 'Mover' });

    const subDetail = getBoardDetail(db, me, sub.id);
    for (const col of subDetail.columns) {
      deleteColumn(db, me, col.id);
    }

    expect(() => updateEntry(db, me, card.id, { targetBoardId: sub.id })).toThrow(DomainError);
  });

  it('filters sidebar tree while preserving ancestor boards and columns', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const drupalCol = createColumn(db, me, ROOT_BOARD_ID, 'Drupal');
    const canvas = createEntry(db, me, drupalCol.id, { type: 'board', title: 'Canvas' });
    const canvasDetail = getBoardDetail(db, me, canvas.id);
    const docsCol = createColumn(db, me, canvasDetail.board.id, 'Guides');
    createEntry(db, me, docsCol.id, { type: 'board', title: 'Drush Tips' });
    createEntry(db, me, root.columns[0].id, { type: 'board', title: 'Unrelated' });

    const tree = getBoardTree(db, me);

    // Empty query returns tree unchanged
    expect(filterBoardTree(tree, '   ')).toBe(tree);

    // Deep board match keeps full parent chain and prunes unrelated siblings
    const byBoard = filterBoardTree(tree, 'drush');
    expect(byBoard).toHaveLength(1);
    expect(byBoard[0].title).toBe('Home');
    expect(byBoard[0].columns.map((c) => c.title)).toEqual(['Drupal']);
    expect(byBoard[0].columns[0].boards.map((b) => b.title)).toEqual(['Canvas']);
    expect(byBoard[0].columns[0].boards[0].columns.map((c) => c.title)).toEqual(['Guides']);
    expect(byBoard[0].columns[0].boards[0].columns[0].boards.map((b) => b.title)).toEqual([
      'Drush Tips',
    ]);

    // Column match keeps its parent board chain
    const byCol = filterBoardTree(tree, 'guide');
    expect(byCol[0].columns.map((c) => c.title)).toEqual(['Drupal']);
    expect(byCol[0].columns[0].boards[0].columns.map((c) => c.title)).toEqual(['Guides']);

    // Non-matching query returns empty array
    expect(filterBoardTree(tree, 'nonexistent-xyz')).toEqual([]);
  });

  it('saves board column structure as templates and creates boards from them or empty', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);

    // Starter Kanban template seeded once
    const initial = listTemplates(db, me);
    expect(initial).toHaveLength(1);
    expect(initial[0].name).toBe('Kanban');
    expect(initial[0].columns).toEqual(['To Do', 'In Progress', 'Done']);

    // Build a custom board with cards and columns
    const source = createEntry(db, me, root.columns[0].id, {
      type: 'board',
      title: 'Content Pipeline',
      templateId: null,
    });
    expect(getBoardDetail(db, me, source.id).columns).toEqual([]);

    const c1 = createColumn(db, me, source.id, 'Ideas');
    createColumn(db, me, source.id, 'Drafting');
    createColumn(db, me, source.id, 'Published');
    createEntry(db, me, c1.id, { type: 'card', title: 'Do not copy this card' });

    const tpl = createTemplateFromBoard(db, me, source.id, {
      name: 'Editorial',
      description: 'Three-stage publishing flow',
    });
    expect(tpl.columns).toEqual(['Ideas', 'Drafting', 'Published']);

    // Create a new board from the template — structure copied, zero entries copied
    const createdFromTpl = createEntry(db, me, root.columns[0].id, {
      type: 'board',
      title: 'Blog Q1',
      templateId: tpl.id,
    });
    const detail = getBoardDetail(db, me, createdFromTpl.id);
    expect(detail.columns.map((c) => c.title)).toEqual(['Ideas', 'Drafting', 'Published']);
    expect(detail.columns.every((c) => c.entries.length === 0)).toBe(true);

    // Unknown template ID rejected
    expect(() =>
      createEntry(db, me, root.columns[0].id, {
        type: 'board',
        title: 'Bad',
        templateId: 'does-not-exist',
      }),
    ).toThrow(DomainError);

    // Delete template
    deleteTemplate(db, me, tpl.id);
    expect(listTemplates(db, me).map((t) => t.name)).toEqual(['Kanban']);
  });

  it('supports collections as columnless grid containers with proper breadcrumbs and nesting', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);

    const colEntry = createEntry(db, me, root.columns[0].id, {
      type: 'collection',
      title: 'Reading List',
      description: 'Articles & bookmarks',
    });

    const colDetail = getBoardDetail(db, me, colEntry.id);
    expect(colDetail.board.type).toBe('collection');
    // Collections have 1 internal hidden column backing their grid
    expect(colDetail.columns).toHaveLength(1);
    const internalColId = colDetail.columns[0].id;

    // Cannot manually add extra columns to a collection
    expect(() => createColumn(db, me, colEntry.id, 'Extra')).toThrow(DomainError);

    // Can add cards and nested boards inside the collection
    createEntry(db, me, internalColId, { type: 'card', title: 'Article 1' });
    const nestedBoard = createEntry(db, me, internalColId, { type: 'board', title: 'Deep Dive' });

    // Breadcrumb skips the collection's hidden internal column
    const deepDetail = getBoardDetail(db, me, nestedBoard.id);
    expect(deepDetail.breadcrumbs).toEqual([
      { id: 'root', title: 'Home', kind: 'board' },
      { id: root.columns[0].id, title: 'To Do', kind: 'column', boardId: 'root' },
      { id: colEntry.id, title: 'Reading List', kind: 'collection' },
      { id: nestedBoard.id, title: 'Deep Dive', kind: 'board' },
    ]);

    // Sidebar tree places nested board directly under collection.children (no hidden column)
    const tree = getBoardTree(db, me);
    const colNode = tree[0].columns[0].boards.find((b) => b.id === colEntry.id)!;
    expect(colNode.type).toBe('collection');
    expect(colNode.columns).toEqual([]);
    expect(colNode.children.map((c) => c.title)).toEqual(['Deep Dive']);

    // Cycle prevention works for collections too
    expect(() => updateEntry(db, me, colEntry.id, { targetBoardId: nestedBoard.id })).toThrow(
      DomainError,
    );

    // Filter preserves collection and its parents
    const filtered = filterBoardTree(tree, 'deep dive');
    expect(filtered[0].columns[0].boards[0].title).toBe('Reading List');
    expect(filtered[0].columns[0].boards[0].children.map((c) => c.title)).toEqual(['Deep Dive']);
  });

  it('converts boards to collections and collections back to boards using a template', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);

    // Create a board with items in multiple columns
    const board = createEntry(db, me, root.columns[0].id, { type: 'board', title: 'Workspace' });
    const bDetail = getBoardDetail(db, me, board.id);
    const card1 = createEntry(db, me, bDetail.columns[0].id, { type: 'card', title: 'First' });
    const card2 = createEntry(db, me, bDetail.columns[1].id, { type: 'card', title: 'Second' });
    const card3 = createEntry(db, me, bDetail.columns[2].id, { type: 'card', title: 'Third' });

    // Plain card cannot be converted
    expect(() => convertContainer(db, me, card1.id, { targetType: 'collection' })).toThrow(
      DomainError,
    );

    // Convert board -> collection: keeps all entries in reading order inside 1 hidden column
    const asCollection = convertContainer(db, me, board.id, { targetType: 'collection' });
    expect(asCollection.board.type).toBe('collection');
    expect(asCollection.columns).toHaveLength(1);
    expect(asCollection.columns[0].entries.map((e) => e.id)).toEqual([
      card1.id,
      card2.id,
      card3.id,
    ]);

    // Reject converting non-empty collection to an empty (0-column) board
    expect(() =>
      convertContainer(db, me, board.id, { targetType: 'board', templateId: null }),
    ).toThrow(DomainError);

    // Save a custom template and convert collection -> board
    const tplSource = createEntry(db, me, root.columns[0].id, {
      type: 'board',
      title: 'Tpl Source',
      templateId: null,
    });
    createColumn(db, me, tplSource.id, 'Inbox');
    createColumn(db, me, tplSource.id, 'Review');
    createColumn(db, me, tplSource.id, 'Done');
    const tpl = createTemplateFromBoard(db, me, tplSource.id, { name: 'Custom Flow' });

    const backToBoard = convertContainer(db, me, board.id, {
      targetType: 'board',
      templateId: tpl.id,
    });
    expect(backToBoard.board.type).toBe('board');
    expect(backToBoard.columns.map((c) => c.title)).toEqual(['Inbox', 'Review', 'Done']);
    // All existing entries land in the first column in order
    expect(backToBoard.columns[0].entries.map((e) => e.id)).toEqual([card1.id, card2.id, card3.id]);
    expect(backToBoard.columns[1].entries).toEqual([]);
    expect(backToBoard.columns[2].entries).toEqual([]);
  });

  it('converts Home to a collection and back', () => {
    const { db, me } = openTestDb();
    const columns = getBoardDetail(db, me, ROOT_BOARD_ID).columns;
    const second = createEntry(db, me, columns[1].id, { type: 'card', title: 'Second' });
    const board = createEntry(db, me, columns[0].id, { type: 'board', title: 'First' });

    const home = convertContainer(db, me, ROOT_BOARD_ID, { targetType: 'collection' });
    expect(home.board).toMatchObject({ id: ROOT_BOARD_ID, type: 'collection', title: 'Home' });
    expect(home.columns.map((c) => c.entries.map((e) => e.id))).toEqual([[board.id, second.id]]);
    expect(() => createColumn(db, me, ROOT_BOARD_ID, 'More')).toThrow(/do not have columns/);

    const [tree] = getBoardTree(db, me);
    expect(tree).toMatchObject({ id: ROOT_BOARD_ID, type: 'collection', columns: [] });
    expect(tree.children.map((b) => [b.id, b.canManage])).toEqual([[board.id, true]]);

    const template = createTemplateFromBoard(db, me, board.id, { name: 'Flow' });
    const back = convertContainer(db, me, ROOT_BOARD_ID, {
      targetType: 'board',
      templateId: template.id,
    });
    expect(back.board.type).toBe('board');
    expect(back.columns[0].entries.map((e) => e.id)).toEqual([board.id, second.id]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('favorites boards, columns, collections, cards, and links', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const colId = root.columns[0].id;

    const subBoard = createEntry(db, me, colId, { type: 'board', title: 'Fav Board' });
    const collection = createEntry(db, me, colId, { type: 'collection', title: 'Fav Collection' });
    const card = createEntry(db, me, colId, { type: 'card', title: 'Fav Card' });
    const link = createEntry(db, me, colId, {
      type: 'link',
      title: 'Fav Link',
      url: 'https://example.com',
    });

    updateEntry(db, me, subBoard.id, { isFavorite: true });
    updateEntry(db, me, collection.id, { isFavorite: true });
    updateColumn(db, me, colId, { isFavorite: true });
    updateEntry(db, me, card.id, { isFavorite: true });
    updateEntry(db, me, link.id, { isFavorite: true });

    const favs = listFavorites(db, me);
    expect(favs.map((f) => `${f.kind}:${f.title}`)).toEqual([
      'board:Fav Board',
      'collection:Fav Collection',
      'column:To Do',
      'card:Fav Card',
      'link:Fav Link',
    ]);

    // Hidden internal collection column must never appear in favorites even if flagged
    const colDetail = getBoardDetail(db, me, collection.id);
    updateColumn(db, me, colDetail.columns[0].id, { isFavorite: true });
    expect(listFavorites(db, me)).toHaveLength(5);

    // Unstarring removes the entry
    updateEntry(db, me, card.id, { isFavorite: false });
    expect(listFavorites(db, me).some((f) => f.id === card.id)).toBe(false);
  });

  it('rejects invalid link URL clearing, collection column deletion, and disallowed embed hosts', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const link = createEntry(db, me, root.columns[0].id, {
      type: 'link',
      title: 'Docs',
      url: 'https://example.com',
    });

    expect(() => updateEntry(db, me, link.id, { url: null })).toThrow(/URL is required/);
    expect(() =>
      updateEntry(db, me, link.id, { embedUrl: 'https://evil.example.com/embed/123456' }),
    ).toThrow(/YouTube and Vimeo/);

    const col = createEntry(db, me, root.columns[0].id, { type: 'collection', title: 'Bookmarks' });
    const colDetail = getBoardDetail(db, me, col.id);
    expect(() => deleteColumn(db, me, colDetail.columns[0].id)).toThrow(/collection column/);
  });

  it('does not bump updated_at on unrelated sibling entries when reordering', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const colId = root.columns[0].id;
    const a = createEntry(db, me, colId, { type: 'card', title: 'A' });
    const b = createEntry(db, me, colId, { type: 'card', title: 'B' });
    db.prepare(`UPDATE entries SET updated_at = '2020-01-01 00:00:00' WHERE id IN (?, ?)`).run(
      a.id,
      b.id,
    );

    const moved = updateEntry(db, me, b.id, { position: 0 });
    expect(moved.position).toBe(0);
    const bRow = db.prepare('SELECT updated_at FROM entries WHERE id = ?').get(b.id) as {
      updated_at: string;
    };
    const c = createEntry(db, me, colId, { type: 'card', title: 'C' });
    db.prepare(`UPDATE entries SET updated_at = '2020-01-01 00:00:00' WHERE id = ?`).run(c.id);
    // Reordering A to index 1 leaves C at index 2 untouched
    updateEntry(db, me, a.id, { position: 1 });
    const cRow = db.prepare('SELECT updated_at FROM entries WHERE id = ?').get(c.id) as {
      updated_at: string;
    };
    expect(bRow.updated_at).toBe('2020-01-01 00:00:00');
    expect(cRow.updated_at).toBe('2020-01-01 00:00:00');
  });

  it('rebuilds the entries of older databases, so that Home can be a collection', () => {
    const { db, me } = openTestDb();
    const columnId = getBoardDetail(db, me, ROOT_BOARD_ID).columns[0].id;
    const card = createEntry(db, me, columnId, { type: 'card', title: 'Marmalade' });
    const objects = () =>
      db
        .prepare(`SELECT type, name FROM sqlite_master WHERE tbl_name = 'entries' ORDER BY name`)
        .all();
    const before = { entries: db.prepare('SELECT * FROM entries').all(), objects: objects() };

    db.exec(UNDO_V22);
    // The table of v16 differs only in its check
    const sqlOf = (where: string) =>
      (
        db
          .prepare(`SELECT sql FROM sqlite_master WHERE tbl_name = 'entries' AND ${where}`)
          .all() as Array<{ sql: string }>
      ).map((row) => row.sql);
    const [table] = sqlOf(`type = 'table'`);
    const dependents = sqlOf(`type != 'table' AND sql IS NOT NULL`);
    const oldTable = table
      .replace('"entries"', 'entries_old')
      .replace(`type IN ('board', 'collection'))`, `type = 'board')`);
    expect(oldTable).toMatch(/CREATE TABLE entries_old[^]*type = 'board'\)/);
    db.exec(`
      PRAGMA foreign_keys = OFF;
      ${oldTable};
      INSERT INTO entries_old SELECT * FROM entries;
      DROP TABLE entries;
      ALTER TABLE entries_old RENAME TO entries;
      ${dependents.join(';')};
      PRAGMA foreign_keys = ON;
      DROP TABLE public_links; DROP TABLE visitor_votes;
      ALTER TABLE users DROP COLUMN is_first_admin;
      PRAGMA user_version = 16;`);
    const toCollection = () =>
      convertContainer(db, me, ROOT_BOARD_ID, { targetType: 'collection' });
    expect(toCollection).toThrow(/CHECK constraint failed/);

    migrateAndSeed(db);
    expect({ entries: db.prepare('SELECT * FROM entries').all(), objects: objects() }).toEqual(
      before,
    );
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(toCollection().board.type).toBe('collection');
    updateEntry(db, me, card.id, { title: 'Clementine' });
    expect(searchEntries(db, me, 'marmalade')).toEqual([]);
    expect(searchEntries(db, me, 'clementine').map((e) => e.id)).toEqual([card.id]);
  });

  it('sets PRAGMA user_version and indexes entries via FTS5 triggers for search', () => {
    const { db, me } = openTestDb();
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(version.user_version).toBe(LATEST_SCHEMA_VERSION);

    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const sub = createEntry(db, me, root.columns[0].id, { type: 'board', title: 'Research Lab' });
    const subDetail = getBoardDetail(db, me, sub.id);
    const card = createEntry(db, me, subDetail.columns[0].id, {
      type: 'card',
      title: 'Quantum Notes',
      description: 'Entanglement experiments and C++ simulation tips.',
    });
    createEntry(db, me, subDetail.columns[0].id, {
      type: 'link',
      title: 'Svelte Docs',
      url: 'https://svelte.dev/docs/kit',
      siteName: 'svelte.dev',
    });

    const hitDesc = searchEntries(db, me, 'entanglement');
    expect(hitDesc).toHaveLength(1);
    expect(hitDesc[0].id).toBe(card.id);
    expect(hitDesc[0].boardId).toBe(sub.id);
    expect(hitDesc[0].location).toBe('Home › To Do › Research Lab › To Do');

    // Punctuation-heavy queries must not throw FTS5 syntax errors
    expect(() => searchEntries(db, me, 'c++ https://foo')).not.toThrow();

    // Update syncs trigger
    updateEntry(db, me, card.id, { description: 'Updated photon notes' });
    expect(searchEntries(db, me, 'entanglement')).toEqual([]);
    expect(searchEntries(db, me, 'photon')).toHaveLength(1);

    // Delete syncs trigger
    deleteEntry(db, me, card.id);
    expect(searchEntries(db, me, 'photon')).toEqual([]);
  });

  it('exports and imports workspace JSON safely without touching credentials', () => {
    const { db, me } = openTestDb();
    db.prepare('UPDATE users SET password_hash = ?').run('hash-placeholder');
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const card = createEntry(db, me, root.columns[0].id, {
      type: 'card',
      title: 'Portable Card',
      description: 'Round-trip body',
    });

    const exported = exportWorkspace(db, me);
    expect(exported.version).toBe(1);
    expect(JSON.stringify(exported)).not.toContain('hash-placeholder');

    // Mutate workspace and re-import
    deleteEntry(db, me, card.id);
    expect(searchEntries(db, me, 'Portable')).toEqual([]);

    const summary = importWorkspace(db, me, exported);
    expect(summary.entries).toBe(exported.entries.length);
    expect(searchEntries(db, me, 'Portable')).toHaveLength(1);

    // Credentials remain untouched
    const userRow = db.prepare('SELECT username FROM users WHERE id = 1').get() as {
      username: string;
    };
    expect(userRow.username).toBe('me');

    // Rejects invalid export payloads
    expect(() => importWorkspace(db, me, { version: 2, entries: [], columns: [] })).toThrow(
      /Invalid export file/,
    );
    expect(() =>
      importWorkspace(db, me, {
        version: 1,
        entries: [{ ...exported.entries[0], id: 'not-root' }],
        columns: [],
        templates: [],
      }),
    ).toThrow(/root board/);

    // Rejects javascript: link URLs
    const colId = root.columns[0].id;
    expect(() =>
      importWorkspace(db, me, {
        ...exported,
        entries: [
          ...exported.entries,
          {
            id: 'evil-link',
            column_id: colId,
            type: 'link',
            title: 'XSS',
            description: '',
            position: 0,
            url: 'javascript:alert(1)',
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
        ],
      }),
    ).toThrow(/Invalid export file/);

    // Rejects columns owned by non-container entries
    expect(() =>
      importWorkspace(db, me, {
        ...exported,
        entries: [
          ...exported.entries,
          {
            id: 'plain-card',
            column_id: colId,
            type: 'card',
            title: 'Card',
            description: '',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
        ],
        columns: [
          ...exported.columns,
          {
            id: 'bad-col',
            board_id: 'plain-card',
            title: 'Bad',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
        ],
      }),
    ).toThrow(/non-container/);

    // Rejects collections without their internal column
    expect(() =>
      importWorkspace(db, me, {
        ...exported,
        entries: [
          ...exported.entries,
          {
            id: 'empty-collection',
            column_id: colId,
            type: 'collection',
            title: 'Col',
            description: '',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
        ],
      }),
    ).toThrow(/exactly 1 internal column/);

    // Rejects cyclic boards disconnected from root
    expect(() =>
      importWorkspace(db, me, {
        ...exported,
        entries: [
          ...exported.entries,
          {
            id: 'cycle-a',
            column_id: 'col-cycle-b',
            type: 'board',
            title: 'A',
            description: '',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
          {
            id: 'cycle-b',
            column_id: 'col-cycle-a',
            type: 'board',
            title: 'B',
            description: '',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
        ],
        columns: [
          ...exported.columns,
          {
            id: 'col-cycle-a',
            board_id: 'cycle-a',
            title: 'CA',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
          {
            id: 'col-cycle-b',
            board_id: 'cycle-b',
            title: 'CB',
            position: 0,
            is_favorite: 0,
            created_at: '2026-01-01 00:00:00',
            updated_at: '2026-01-01 00:00:00',
          },
        ],
      }),
    ).toThrow(/unreachable or cyclic/);
  });

  it('ranks title matches above description-only matches in FTS5 search', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    const colId = root.columns[0].id;
    createEntry(db, me, colId, {
      type: 'card',
      title: 'Misc Notes',
      description: 'alpha alpha alpha alpha mentioned in body only',
    });
    const titleCard = createEntry(db, me, colId, {
      type: 'card',
      title: 'Alpha Handbook',
      description: 'short guide',
    });

    const results = searchEntries(db, me, 'alpha');
    expect(results.length).toBe(2);
    expect(results[0].id).toBe(titleCard.id);
  });

  it('finds nested boards without reading the cards next to them', () => {
    const { db, me } = openTestDb();
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${VISIBLE_BOARDS} SELECT id FROM visible_boards`)
      .all(...visibleBoardsParams(me)) as Array<{ detail: string }>;
    expect(plan.map((step) => step.detail).join('\n')).toContain('idx_entries_containers');
  });

  it('refuses to open a database from a newer schema version', () => {
    const { db } = openTestDb();
    db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1};`);
    expect(() => migrateAndSeed(db)).toThrow(/newer than this Matryo build supports/);
  });

  it('prevents cycles, counts all descendants, and preserves full breadcrumbs at 70 levels', () => {
    const { db, me } = openTestDb();
    const root = getBoardDetail(db, me, ROOT_BOARD_ID);
    let currentColId = root.columns[0].id;
    let firstBoardId = '';
    let lastBoardId = '';
    for (let i = 0; i < 70; i++) {
      const b = createEntry(db, me, currentColId, { type: 'board', title: `L${i}` });
      if (i === 0) firstBoardId = b.id;
      lastBoardId = b.id;
      currentColId = getBoardDetail(db, me, b.id).columns[0].id;
    }

    expect(() => updateEntry(db, me, firstBoardId, { targetBoardId: lastBoardId })).toThrow(
      /into itself or one of its nested items/,
    );
    expect(getEntryCascadeStats(db, me, firstBoardId)).toEqual({ cards: 0, boards: 69 });
    expect(getColumnCascadeStats(db, me, root.columns[0].id)).toEqual({ cards: 0, boards: 70 });
    expect(getBoardDetail(db, me, lastBoardId).breadcrumbs[0].id).toBe(ROOT_BOARD_ID);
  });
});
