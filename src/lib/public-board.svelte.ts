import { m } from '#lib/paraglide/messages.js';
import { invalidateAll } from '$app/navigation';
import { apiRequest } from './api.js';
import { followEvents } from './event-stream.js';
import { toasts } from './toast.svelte.js';
import type { EntrySummary } from './types.js';

const RELOAD_INTERVAL_MS = 2000;
/** Keeps pages that hear about a change at the same time from loading it at the same time. */
const MAX_JITTER_MS = 1000;

/** Loads a public board again when something on it has changed. Returns a function to stop that. */
export function followPublicBoard(api: string, version: string, onReloaded: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextAt = 0;
  const reload = async () => {
    timer = undefined;
    nextAt = Date.now() + RELOAD_INTERVAL_MS;
    await invalidateAll();
    onReloaded();
  };
  const schedule = () => {
    timer ??= setTimeout(
      () => void reload(),
      Math.max(nextAt - Date.now(), 0) + Math.random() * MAX_JITTER_MS,
    );
  };
  // The link may have ended while the tab was in the background, which only loading the page shows.
  const stop = followEvents(`${api}/events`, version, schedule, schedule);
  return () => {
    clearTimeout(timer);
    stop();
  };
}

/** Votes on a public board. They show right away and are saved one after the other. */
export class PublicVotes {
  /** Votes that the loaded board may not contain yet. */
  #chosen = $state.raw<Record<string, number>>({});
  /** By the address to save them at. */
  #unsaved = new Map<string, { entryId: string; count: number }>();
  #isSaving = false;

  /** The entry with the votes chosen on this page, whether or not the loaded data has them. */
  apply(entry: EntrySummary): EntrySummary {
    const count = this.#chosen[entry.id];
    if (count === undefined) return entry;
    return { ...entry, myVotes: count, voteCount: entry.voteCount - entry.myVotes + count };
  }

  set(api: string, entryId: string, count: number): void {
    this.#chosen = { ...this.#chosen, [entryId]: count };
    this.#unsaved.set(`${api}/entries/${encodeURIComponent(entryId)}/votes`, { entryId, count });
    if (!this.#isSaving) void this.#save();
  }

  /** The first vote brings the cookie that the next ones need, so there is only one at a time. */
  async #save(): Promise<void> {
    this.#isSaving = true;
    while (this.#unsaved.size > 0) {
      for (const [path, { entryId, count }] of this.#unsaved) {
        this.#unsaved.delete(path);
        try {
          await apiRequest(path, { method: 'PUT', body: JSON.stringify({ count }) });
        } catch (err) {
          if (!this.#unsaved.has(path)) {
            const { [entryId]: _, ...others } = this.#chosen;
            this.#chosen = others;
          }
          toasts.showError(err, m.failed_to_change_your_vote());
        }
      }
      await invalidateAll();
    }
    this.#chosen = {};
    this.#isSaving = false;
  }
}
