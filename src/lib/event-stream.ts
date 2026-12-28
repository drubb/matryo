import { CLIENT_ID } from './api.js';

/** The browser reconnects on its own, but gives up after an error answer, for example by a proxy. */
const RECONNECT_MS = 15_000;

/**
 * Receives events from the server while the tab is visible. `version` belongs to the data the page
 * was loaded with, so the server can tell if the page has missed something. Returns a function to
 * stop that.
 */
export function followEvents<T>(
  path: string,
  version: string,
  onEvent: (event: T) => void,
  /** The server has refused the connection. Not called again before a connection has worked. */
  onRefused?: () => void,
): () => void {
  let source: EventSource | null = null;
  let isRefused = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    clearTimeout(timer);
    if (document.hidden || source) return;
    const opened = new EventSource(
      `${path}?${new URLSearchParams({ client: CLIENT_ID, since: version })}`,
    );
    opened.onopen = () => (isRefused = false);
    opened.onmessage = (message: MessageEvent<string>) => {
      version = message.lastEventId;
      onEvent(JSON.parse(message.data) as T);
    };
    opened.onerror = () => {
      if (opened.readyState !== EventSource.CLOSED) return;
      source = null;
      timer = setTimeout(connect, RECONNECT_MS);
      if (!isRefused) onRefused?.();
      isRefused = true;
    };
    source = opened;
  };
  const disconnect = () => {
    clearTimeout(timer);
    source?.close();
    source = null;
  };
  const onVisibilityChange = () => (document.hidden ? disconnect() : connect());

  connect();
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    disconnect();
  };
}
