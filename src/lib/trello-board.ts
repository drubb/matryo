import { parseTrelloBoard, type ParsedImport } from './import-files.js';
import type { TrelloBoardAnswer, TrelloPage } from './types.js';

type Post = <T>(path: 'board' | 'page', body: object) => Promise<T>;

/** Reads a board from Trello, page by page, and turns it into what an import needs. */
export async function readTrelloBoard(
  post: Post,
  boardId: string,
  onProgress: (read: { cards: number; comments: number }) => void = () => {},
): Promise<ParsedImport> {
  const { board, ...limits } = await post<TrelloBoardAnswer>('board', { boardId });
  const read = { cards: 0, comments: 0 };
  const readAll = async (kind: 'cards' | 'comments') => {
    const all: TrelloPage['items'] = [];
    let before: string | null = null;
    do {
      const page: TrelloPage = await post<TrelloPage>('page', { boardId, kind, before });
      all.push(...page.items);
      read[kind] = all.length;
      onProgress({ ...read });
      before = page.next;
    } while (before);
    return all;
  };
  const cards = await readAll('cards');
  const actions = await readAll('comments');
  // The JSON export has the checklists of all cards in one list
  const checklists = cards.flatMap((c) => (Array.isArray(c.checklists) ? c.checklists : []));
  return parseTrelloBoard({ ...board, cards, checklists, actions }, limits);
}
