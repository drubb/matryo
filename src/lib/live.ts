import { m } from '#lib/paraglide/messages.js';
import { goto, invalidate, invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import { ApiError, apiRequest, CLIENT_ID, isWriting } from './api.js';
import { BOARD_DEPENDENCY } from './board-state.svelte.js';
import { getActiveDrag } from './dnd.js';
import { toasts } from './toast.svelte.js';
import type { LiveEvent } from './types.js';

/** How long to wait before looking again whether a reload would disturb something. */
const BUSY_RETRY_MS = 400;
/** The browser reconnects on its own, but gives up after an error answer, for example by a proxy. */
const RECONNECT_MS = 15_000;

/**
 * Keeps the page up to date with changes by other people and in other tabs. Changes made in this
 * tab are not announced to it, since it reloads its data itself.
 */
class LiveUpdates {
  #source: EventSource | null = null;
  #version = '';
  #pending: { boards: Set<string>; all: boolean; checkAccess: boolean } | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #detailListeners = new Map<() => void, string>();
  #inboxListeners = new Set<() => void>();

  /** Connects while the tab is visible. `version` belongs to the data the page was loaded with. */
  start(version: string, isBusy: () => boolean): () => void {
    this.#version = version;
    const flush = async () => {
      if (!this.#pending) return;
      const isDisturbing =
        isBusy() || isWriting() || getActiveDrag() || document.querySelector('dialog[open]');
      if (!isDisturbing) await this.#reload();
      if (this.#pending) schedule(BUSY_RETRY_MS);
    };
    const schedule = (delay: number) => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void flush(), delay);
    };
    const connect = () => {
      clearTimeout(this.#reconnectTimer);
      if (document.hidden || this.#source) return;
      const query = new URLSearchParams({ client: CLIENT_ID, since: this.#version });
      const source = new EventSource(`/api/events?${query}`);
      source.onmessage = (message: MessageEvent<string>) => {
        this.#version = message.lastEventId;
        this.#receive(JSON.parse(message.data) as LiveEvent);
        schedule(0);
      };
      source.onerror = () => {
        if (source.readyState !== EventSource.CLOSED) return;
        this.#source = null;
        this.#reconnectTimer = setTimeout(connect, RECONNECT_MS);
      };
      this.#source = source;
    };
    const disconnect = () => {
      clearTimeout(this.#reconnectTimer);
      this.#source?.close();
      this.#source = null;
    };
    const onVisibilityChange = () => (document.hidden ? disconnect() : connect());

    connect();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearTimeout(this.#timer);
      disconnect();
      this.#pending = null;
    };
  }

  /** Calls back when comments or files of an entry may have changed. Returns a function to stop that. */
  onDetails(entryId: string, reload: () => void): () => void {
    this.#detailListeners.set(reload, entryId);
    return () => this.#detailListeners.delete(reload);
  }

  /** Calls back when the inbox has changed. Returns a function to stop that. */
  onInbox(reload: () => void): () => void {
    this.#inboxListeners.add(reload);
    return () => this.#inboxListeners.delete(reload);
  }

  /** For changes of the inbox in this tab, which the server does not announce to it. */
  inboxChanged(): void {
    for (const reload of this.#inboxListeners) reload();
  }

  #receive(event: LiveEvent): void {
    if (event.inbox) this.inboxChanged();
    this.#pending ??= { boards: new Set(), all: false, checkAccess: false };
    for (const id of event.boards) this.#pending.boards.add(id);
    this.#pending.all ||= event.sidebar;
    this.#pending.checkAccess ||= event.lostAccess;
    // An open entry shows new comments and files right away, since that disturbs nothing.
    for (const [reload, entryId] of this.#detailListeners) {
      if (event.lostAccess || event.details.includes(entryId)) reload();
    }
  }

  async #reload(): Promise<void> {
    const pending = this.#pending!;
    this.#pending = null;
    // Pages without a board show entries of all of them, so any change can matter.
    const boardId: string | undefined = page.data.boardDetail?.board.id;
    if (pending.checkAccess && boardId && boardId !== 'root') {
      try {
        await apiRequest(`/api/boards/${encodeURIComponent(boardId)}/members`);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          await goto('/', { invalidateAll: true });
          toasts.show(m.this_board_is_no_longer_available(), 'info');
        }
        return;
      }
    }
    if (pending.all) await invalidateAll();
    else if (!boardId || pending.boards.has(boardId)) await invalidate(BOARD_DEPENDENCY);
  }
}

/** Only used in the browser, so the server never writes to this shared instance. */
export const liveUpdates = new LiveUpdates();
