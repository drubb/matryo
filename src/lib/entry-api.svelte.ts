import { m } from '#lib/paraglide/messages.js';
import { ApiError, apiRequest, CancelledError } from './api.js';
import type { BulkPayload, EntrySummary, UpdateEntryPayload } from './types.js';

interface Question {
  message: string;
  answer: (confirmed: boolean) => void;
}

/** The question before an entry moves to another owner, rendered once in the layout. */
class TransferPrompt {
  current = $state.raw<Question | null>(null);

  ask(message: string): Promise<boolean> {
    this.current?.answer(false);
    return new Promise((resolve) => {
      this.current = {
        message,
        answer: (confirmed) => {
          this.current = null;
          resolve(confirmed);
        },
      };
    });
  }
}

/** Only used from event handlers, so the server never writes to this shared instance. */
export const transferPrompt = new TransferPrompt();

/**
 * The server refuses moves to another owner with 428 until they are confirmed, so every way of
 * moving something asks the same question.
 */
async function sendWithTransfer<T>(send: (extra: { transferOwnership?: true }) => Promise<T>) {
  try {
    return await send({});
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 428) throw err;
    if (!(await transferPrompt.ask(err.message))) throw new CancelledError(m.nothing_was_changed());
    return send({ transferOwnership: true });
  }
}

/** Changes an entry. */
export function patchEntry(id: string, patch: UpdateEntryPayload): Promise<EntrySummary> {
  return sendWithTransfer((extra) =>
    apiRequest<EntrySummary>(`/api/entries/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, ...extra }),
    }),
  );
}

/** Does the same to several entries at once. */
export function changeEntries(
  payload: BulkPayload,
): Promise<{ changed: number; trashIds?: string[] }> {
  return sendWithTransfer((extra) =>
    apiRequest('/api/entries/bulk', {
      method: 'POST',
      body: JSON.stringify({ ...payload, ...extra }),
    }),
  );
}
