import { ApiError, apiRequest, CancelledError } from './api.js';
import type { EntrySummary, UpdateEntryPayload } from './types.js';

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
 * Changes an entry. The server refuses moves to another owner with 428 until they are confirmed,
 * so every way of moving something asks the same question.
 */
export async function patchEntry(id: string, patch: UpdateEntryPayload): Promise<EntrySummary> {
  const send = (body: UpdateEntryPayload) =>
    apiRequest<EntrySummary>(`/api/entries/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  try {
    return await send(patch);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 428) throw err;
    if (!(await transferPrompt.ask(err.message))) throw new CancelledError('Nothing was changed');
    return send({ ...patch, transferOwnership: true });
  }
}
