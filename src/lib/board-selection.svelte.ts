import { m } from '#lib/paraglide/messages.js';
import { SvelteSet } from 'svelte/reactivity';
import type { BoardState } from './board-state.svelte.js';
import { changeEntries } from './entry-api.svelte.js';
import { toasts } from './toast.svelte.js';
import type { EntrySummary } from './types.js';

export type BulkChange =
  | { action: 'move'; columnId: string }
  | { action: 'move'; targetBoardId: string }
  | { action: 'label'; add: string[]; remove: string[] }
  | { action: 'due'; dueDate: string | null }
  | { action: 'done'; isDone: boolean }
  | { action: 'archive' }
  | { action: 'delete' };

export function countEntries(count: number): string {
  return m.count_entries({ count });
}

/** The mode in which several entries of the board can be selected and changed at once. */
export class BoardSelection {
  active = $state(false);
  busy = $state(false);
  #ids = new SvelteSet<string>();
  #state: BoardState;
  #isVisible: (entry: EntrySummary) => boolean;

  /** Entries that can be selected, in the order of the board. */
  visible: EntrySummary[];
  /** What a filter hides is not part of the selection, so no action reaches unseen entries. */
  entries: EntrySummary[];

  constructor(state: BoardState, isVisible: (entry: EntrySummary) => boolean) {
    this.#state = state;
    this.#isVisible = isVisible;
    this.visible = $derived(
      this.active ? this.#state.columns.flatMap((c) => c.entries.filter(this.#isVisible)) : [],
    );
    this.entries = $derived(this.visible.filter((e) => this.#ids.has(e.id)));
  }

  has = (entry: EntrySummary): boolean => this.#ids.has(entry.id);

  start(entryId?: string): void {
    this.active = true;
    if (entryId) this.#ids.add(entryId);
  }

  stop(): void {
    this.active = false;
    this.#ids.clear();
  }

  set = (entries: EntrySummary[], selected: boolean): void => {
    for (const { id } of entries) {
      if (selected) this.#ids.add(id);
      else this.#ids.delete(id);
    }
  };

  /** Applies a change to the selected entries. Returns false if the server refused it. */
  async apply(change: BulkChange): Promise<false | { ids: string[]; trashIds: string[] }> {
    const ids = this.entries.map((e) => e.id);
    this.busy = true;
    try {
      const { trashIds = [] } = await changeEntries({ ...change, ids });
      await this.#state.refresh();
      return { ids, trashIds };
    } catch (err) {
      toasts.showError(err, m.failed_to_change_the_entries());
      return false;
    } finally {
      this.busy = false;
    }
  }
}
