import { invalidate, invalidateAll } from '$app/navigation';
import { apiRequest } from './api.js';
import { patchEntry } from './entry-api.svelte.js';
import { boardHref } from './hrefs.js';
import { toasts } from './toast.svelte.js';
import type {
  BoardDetail,
  ColumnWithEntries,
  CreateEntryPayload,
  EntrySummary,
  EntryType,
  UpdateEntryPayload,
} from './types.js';

/** Load dependency of the board pages and My work. Refreshing it leaves the sidebar data alone. */
export const BOARD_DEPENDENCY = 'matryo:board';

export interface FoundEntry {
  column: ColumnWithEntries;
  entry: EntrySummary;
  index: number;
}

export function isContainerType(type: EntryType): boolean {
  return type === 'board' || type === 'collection';
}

function withPositions<T extends { position: number }>(items: T[]): T[] {
  return items.map((item, position) => ({ ...item, position }));
}

/**
 * The board on screen. Changes show up immediately and are rolled back if the server refuses them.
 * `board` and `columns` follow the loaded data and can be overridden until the next load.
 */
export class BoardState {
  #detail: () => BoardDetail;
  board = $derived.by(() => this.#detail().board);
  columns = $derived.by(() => this.#detail().columns);
  isCollection = $derived(this.board.type === 'collection');

  constructor(detail: () => BoardDetail) {
    this.#detail = detail;
  }

  findEntry(entryId: string): FoundEntry | null {
    for (const column of this.columns) {
      const index = column.entries.findIndex((e) => e.id === entryId);
      if (index !== -1) return { column, entry: column.entries[index], index };
    }
    return null;
  }

  /** Link of the board or collection around this one. */
  get parentHref(): string {
    const parent = this.#detail()
      .breadcrumbs.filter((b) => b.kind !== 'column' && b.id !== this.board.id)
      .at(-1);
    return boardHref(parent?.id ?? 'root');
  }

  mapEntries(change: (entries: EntrySummary[]) => EntrySummary[]): void {
    this.columns = this.columns.map((c) => ({ ...c, entries: change(c.entries) }));
  }

  replaceEntry(entryId: string, patch: Partial<EntrySummary>): void {
    this.mapEntries((entries) => entries.map((e) => (e.id === entryId ? { ...e, ...patch } : e)));
  }

  removeEntry(entryId: string): void {
    this.mapEntries((entries) => entries.filter((e) => e.id !== entryId));
  }

  replaceColumn(columnId: string, patch: Partial<ColumnWithEntries>): void {
    this.columns = this.columns.map((c) => (c.id === columnId ? { ...c, ...patch } : c));
  }

  moveEntryLocally(entryId: string, destColumnId: string, position: number): boolean {
    const source = this.findEntry(entryId);
    if (!source) return false;
    const moved = { ...source.entry, columnId: destColumnId };
    this.columns = this.columns.map((c) => {
      if (c.id !== source.column.id && c.id !== destColumnId) return c;
      const entries = c.entries.filter((e) => e.id !== entryId);
      if (c.id === destColumnId) {
        entries.splice(Math.max(0, Math.min(position, entries.length)), 0, moved);
      }
      return { ...c, entries: withPositions(entries) };
    });
    return true;
  }

  moveColumnLocally(columnId: string, position: number): void {
    const moving = this.columns.find((c) => c.id === columnId);
    if (!moving) return;
    const rest = this.columns.filter((c) => c.id !== columnId);
    rest.splice(position, 0, moving);
    this.columns = withPositions(rest);
  }

  /** Reloads this board, and the sidebar too unless the change cannot affect it. */
  refresh(scope: 'board' | 'all' = 'all'): Promise<void> {
    return scope === 'board' ? invalidate(BOARD_DEPENDENCY) : invalidateAll();
  }

  /** Cards and links only appear in the sidebar as favorites. */
  scopeFor(entry: Pick<EntrySummary, 'type' | 'isFavorite'> | undefined): 'board' | 'all' {
    return entry && !isContainerType(entry.type) && !entry.isFavorite ? 'board' : 'all';
  }

  /** Applies a change on screen, sends it, and undoes it on failure. Returns true on success. */
  async optimistic(
    apply: () => void,
    send: () => Promise<unknown>,
    options: { failure: string; scope?: 'board' | 'all' },
  ): Promise<boolean> {
    const previous = { board: this.board, columns: this.columns };
    apply();
    try {
      await send();
      await this.refresh(options.scope);
      return true;
    } catch (err) {
      this.board = previous.board;
      this.columns = previous.columns;
      toasts.showError(err, options.failure);
      return false;
    }
  }

  patchEntry(entryId: string, patch: UpdateEntryPayload): Promise<EntrySummary> {
    return patchEntry(entryId, patch);
  }

  patchColumn(
    columnId: string,
    patch: { title?: string; position?: number; isFavorite?: boolean },
  ): Promise<unknown> {
    return apiRequest(`/api/columns/${encodeURIComponent(columnId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }

  async addColumn(title: string): Promise<boolean> {
    try {
      const column = await apiRequest<ColumnWithEntries>(
        `/api/boards/${encodeURIComponent(this.board.id)}/columns`,
        {
          method: 'POST',
          body: JSON.stringify({ title }),
        },
      );
      this.columns = [...this.columns, column];
      await this.refresh();
      return true;
    } catch (err) {
      toasts.showError(err, 'Failed to create column');
      return false;
    }
  }

  renameColumn(columnId: string, title: string): Promise<boolean> {
    return this.optimistic(
      () => this.replaceColumn(columnId, { title }),
      () => this.patchColumn(columnId, { title }),
      { failure: 'Failed to rename column' },
    );
  }

  toggleFavoriteColumn(column: ColumnWithEntries): Promise<boolean> {
    const isFavorite = !column.isFavorite;
    return this.optimistic(
      () => this.replaceColumn(column.id, { isFavorite }),
      () => this.patchColumn(column.id, { isFavorite }),
      { failure: 'Failed to update favorite' },
    );
  }

  toggleFavoriteEntry(entry: Pick<EntrySummary, 'id' | 'isFavorite'>): Promise<boolean> {
    const isFavorite = !entry.isFavorite;
    return this.optimistic(
      () => {
        if (entry.id === this.board.id) this.board = { ...this.board, isFavorite };
        else this.replaceEntry(entry.id, { isFavorite });
      },
      () => this.patchEntry(entry.id, { isFavorite }),
      { failure: 'Failed to update favorite' },
    );
  }

  toggleVote(entry: EntrySummary): Promise<boolean> {
    const hasVoted = !entry.hasVoted;
    return this.optimistic(
      () =>
        this.replaceEntry(entry.id, {
          hasVoted,
          voteCount: entry.voteCount + (hasVoted ? 1 : -1),
        }),
      () =>
        apiRequest(`/api/entries/${encodeURIComponent(entry.id)}/votes`, {
          method: hasVoted ? 'PUT' : 'DELETE',
        }),
      { failure: 'Failed to change your vote', scope: 'board' },
    );
  }

  async createEntry(columnId: string, payload: CreateEntryPayload): Promise<void> {
    try {
      const created = await apiRequest<EntrySummary>(
        `/api/columns/${encodeURIComponent(columnId)}/entries`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      this.columns = this.columns.map((c) =>
        c.id === columnId ? { ...c, entries: [...c.entries, created] } : c,
      );
      if (isContainerType(payload.type)) await this.refresh();
    } catch (err) {
      toasts.showError(err, 'Failed to create entry');
      throw err;
    }
  }

  async moveEntry(entryId: string, destColumnId: string, position: number): Promise<void> {
    const source = this.findEntry(entryId);
    if (!source) return;
    if (source.column.id === destColumnId && source.index === position) return;
    await this.optimistic(
      () => this.moveEntryLocally(entryId, destColumnId, position),
      () => this.patchEntry(entryId, { columnId: destColumnId, position }),
      { failure: 'Failed to move entry', scope: this.scopeFor(source.entry) },
    );
  }

  async moveColumn(columnId: string, position: number): Promise<void> {
    const current = this.columns.findIndex((c) => c.id === columnId);
    const target = Math.max(0, Math.min(position, this.columns.length - 1));
    if (current === -1 || current === target) return;
    await this.optimistic(
      () => this.moveColumnLocally(columnId, target),
      () => this.patchColumn(columnId, { position: target }),
      { failure: 'Failed to reorder column' },
    );
  }

  /** Brings in an entry that is not on this board, such as one dragged from the sidebar. */
  async receiveEntry(entryId: string, column: ColumnWithEntries, position: number) {
    try {
      await this.patchEntry(entryId, { columnId: column.id, position });
      const place = this.isCollection ? this.board.title : column.title;
      toasts.show(`Moved item into “${place}”`, 'success');
      await this.refresh();
    } catch (err) {
      toasts.showError(err, 'Failed to move entry');
    }
  }

  /** Moves an entry into a board or collection shown as a tile on this board. */
  async nestEntry(entryId: string, target: EntrySummary): Promise<void> {
    const source = this.findEntry(entryId);
    const moved = await this.optimistic(
      () => {
        if (!source) return;
        this.removeEntry(entryId);
        const counter = isContainerType(source.entry.type) ? 'boardCount' : 'cardCount';
        this.replaceEntry(target.id, { [counter]: (target[counter] ?? 0) + 1 });
      },
      () => this.patchEntry(entryId, { targetBoardId: target.id }),
      { failure: 'Could not move entry into board' },
    );
    if (moved) {
      const what = source ? `“${source.entry.title}”` : 'item';
      toasts.show(`Moved ${what} into “${target.title}”`, 'success');
    }
  }
}
