import { m } from '#lib/paraglide/messages.js';
import { invalidate, invalidateAll } from '$app/navigation';
import { apiRequest } from './api.js';
import { isDoneAfterMove } from './done.js';
import { patchEntry } from './entry-api.svelte.js';
import { boardHref } from './hrefs.js';
import { toasts } from './toast.svelte.js';
import type {
  BoardDetail,
  ColumnWithEntries,
  CreateEntryPayload,
  EntryCounts,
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
    patch: {
      title?: string;
      position?: number;
      isFavorite?: boolean;
      marksDone?: boolean;
      completeEntries?: boolean;
    },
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
      toasts.showError(err, m.failed_to_create_column());
      return false;
    }
  }

  renameColumn(columnId: string, title: string): Promise<boolean> {
    return this.optimistic(
      () => this.replaceColumn(columnId, { title }),
      () => this.patchColumn(columnId, { title }),
      { failure: m.failed_to_rename_column() },
    );
  }

  /** Sets whether the column marks what arrives there as done, and maybe what is there already. */
  setMarksDone(columnId: string, marksDone: boolean, completeEntries = false): Promise<boolean> {
    return this.optimistic(
      () => {
        this.replaceColumn(columnId, { marksDone });
        if (!completeEntries) return;
        const entries = this.columns.find((c) => c.id === columnId)?.entries ?? [];
        this.replaceColumn(columnId, { entries: entries.map((e) => ({ ...e, isDone: true })) });
      },
      () => this.patchColumn(columnId, { marksDone, completeEntries }),
      { failure: m.failed_to_change_the_column() },
    );
  }

  /** Done entries hide their reminders, whose number the layout shows. */
  toggleDone(entry: Pick<EntrySummary, 'id' | 'isDone' | 'dueDate'>): Promise<boolean> {
    const isDone = !entry.isDone;
    return this.optimistic(
      () => this.replaceEntry(entry.id, { isDone }),
      () => this.patchEntry(entry.id, { isDone }),
      { failure: m.failed_to_change_the_status(), scope: entry.dueDate ? 'all' : 'board' },
    );
  }

  toggleFavoriteColumn(column: ColumnWithEntries): Promise<boolean> {
    const isFavorite = !column.isFavorite;
    return this.optimistic(
      () => this.replaceColumn(column.id, { isFavorite }),
      () => this.patchColumn(column.id, { isFavorite }),
      { failure: m.failed_to_update_favorite() },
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
      { failure: m.failed_to_update_favorite() },
    );
  }

  /** Votes that are not saved yet, with the numbers to go back to if that fails. */
  #votes = new Map<string, { count: number; before: EntryCounts }>();
  #savingVotes: Promise<void> | null = null;

  /**
   * Sets the user's votes for an entry. Several clicks in a row are saved one after the other, and
   * the board is only loaded again after the last one, so its numbers do not jump back and forth.
   */
  setVotes(entry: EntrySummary, count: number): Promise<void> {
    const { voteCount, myVotes } = entry;
    this.#votes.set(entry.id, {
      count,
      before: this.#votes.get(entry.id)?.before ?? { voteCount, myVotes },
    });
    this.replaceEntry(entry.id, { voteCount: voteCount + count - myVotes, myVotes: count });
    this.#savingVotes ??= this.#saveVotes().finally(() => (this.#savingVotes = null));
    return this.#savingVotes;
  }

  async #saveVotes(): Promise<void> {
    while (this.#votes.size > 0) {
      await this.#sendVotes();
      await this.refresh('board');
      // Clicks from the meantime are not part of what was loaded
      for (const [id, votes] of this.#votes) {
        const entry = this.findEntry(id)?.entry;
        if (!entry) continue;
        const { voteCount, myVotes } = entry;
        votes.before = { voteCount, myVotes };
        this.replaceEntry(id, {
          voteCount: voteCount + votes.count - myVotes,
          myVotes: votes.count,
        });
      }
    }
  }

  /** New clicks while this runs are added to the end of the list. */
  async #sendVotes(): Promise<void> {
    for (const [id, { count, before }] of this.#votes) {
      this.#votes.delete(id);
      try {
        await apiRequest(`/api/entries/${encodeURIComponent(id)}/votes`, {
          method: 'PUT',
          body: JSON.stringify({ count }),
        });
      } catch (err) {
        for (const [other, votes] of this.#votes) this.replaceEntry(other, votes.before);
        this.#votes.clear();
        this.replaceEntry(id, before);
        toasts.showError(err, m.failed_to_change_your_vote());
      }
    }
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
      toasts.showError(err, m.failed_to_create_entry());
      throw err;
    }
  }

  async moveEntry(entryId: string, destColumnId: string, position: number): Promise<void> {
    const source = this.findEntry(entryId);
    if (!source) return;
    if (source.column.id === destColumnId && source.index === position) return;
    const target = this.columns.find((c) => c.id === destColumnId);
    const wasDone = source.entry.isDone;
    const isDone =
      target && target.id !== source.column.id
        ? isDoneAfterMove(wasDone, source.column, target)
        : wasDone;
    await this.optimistic(
      () => {
        this.moveEntryLocally(entryId, destColumnId, position);
        this.replaceEntry(entryId, { isDone });
      },
      () => this.patchEntry(entryId, { columnId: destColumnId, position }),
      {
        failure: m.failed_to_move_entry(),
        scope: isDone !== wasDone && source.entry.dueDate ? 'all' : this.scopeFor(source.entry),
      },
    );
  }

  async moveColumn(columnId: string, position: number): Promise<void> {
    const current = this.columns.findIndex((c) => c.id === columnId);
    const target = Math.max(0, Math.min(position, this.columns.length - 1));
    if (current === -1 || current === target) return;
    await this.optimistic(
      () => this.moveColumnLocally(columnId, target),
      () => this.patchColumn(columnId, { position: target }),
      { failure: m.failed_to_reorder_column() },
    );
  }

  /** Brings in an entry that is not on this board, such as one dragged from the sidebar. */
  async receiveEntry(entryId: string, column: ColumnWithEntries, position: number) {
    try {
      await this.patchEntry(entryId, { columnId: column.id, position });
      const place = this.isCollection ? this.board.title : column.title;
      toasts.show(m.moved_item_into_title({ title: place }), 'success');
      await this.refresh();
    } catch (err) {
      toasts.showError(err, m.failed_to_move_entry());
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
      { failure: m.could_not_move_entry_into_board() },
    );
    if (moved) {
      toasts.show(
        source
          ? m.moved_entry_into_title({ entry: source.entry.title, title: target.title })
          : m.moved_item_into_title({ title: target.title }),
        'success',
      );
    }
  }
}
