import { m } from '#lib/paraglide/messages.js';
import { ApiError, apiRequest } from './api.js';
import type { TrelloFile } from './import-files.js';

/** Trello counts requests in windows of this length. */
const RATE_LIMIT_PAUSE_MS = 10_000;
const MAX_ATTEMPTS = 5;

/**
 * Attaches the files of an imported Trello board, one after the other. Each one is a link until
 * the server has stored it, so stopping at any time loses nothing.
 */
export class TrelloFiles {
  total = $state(0);
  /** How many are finished, successfully or not. */
  handled = $state(0);
  stored = $state(0);
  running = $state(false);
  stopping = $state(false);
  /** Files that stayed links. */
  remaining = $state.raw<Array<{ file: TrelloFile; reason: string }>>([]);

  /** `refs` says which entry a card has become. The token is only kept while this runs. */
  async run(token: string, files: TrelloFile[], refs: Record<string, string>): Promise<void> {
    const queue = files.filter((f) => !f.problem);
    this.total = queue.length;
    this.handled = 0;
    this.stored = 0;
    this.stopping = false;
    this.remaining = files.flatMap((file) =>
      file.problem ? [{ file, reason: file.problem }] : [],
    );
    this.running = true;
    /** Why no other file can work either. */
    let giveUp = '';
    try {
      for (const file of queue) {
        let reason = this.stopping ? m.you_stopped_before_this_file() : giveUp;
        if (!reason) {
          try {
            await this.#store(token, file, refs[file.ref]);
            this.stored++;
          } catch (err) {
            reason = err instanceof Error ? err.message : m.import_failed();
            // The token does not work anymore, or the session has ended
            if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
              giveUp = reason;
            }
          }
        }
        if (reason) this.remaining = [...this.remaining, { file, reason }];
        this.handled++;
      }
    } finally {
      this.running = false;
    }
  }

  async #store(token: string, file: TrelloFile, entryId: string): Promise<void> {
    const { cardId, attachmentId, name, url } = file;
    for (let attempt = 1; ; attempt++) {
      try {
        await apiRequest('/api/import/trello/file', {
          method: 'POST',
          body: JSON.stringify({ token, entryId, cardId, attachmentId, name, url }),
        });
        return;
      } catch (err) {
        // Without a status, the connection was lost. The server never stores a file twice.
        const canRetry = !(err instanceof ApiError) || err.status === 429;
        if (!canRetry || attempt >= MAX_ATTEMPTS || this.stopping) throw err;
        await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_PAUSE_MS));
      }
    }
  }
}
