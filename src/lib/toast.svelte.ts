import { CancelledError } from './api.js';

export type ToastTone = 'error' | 'success' | 'info';

export interface ToastAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface ToastMessage {
  message: string;
  tone: ToastTone;
  action?: ToastAction;
}

const DURATION_MS = 3600;
const DURATION_WITH_ACTION_MS = 10_000;

class ToastStore {
  current = $state.raw<ToastMessage | null>(null);
  #timer: ReturnType<typeof setTimeout> | undefined;

  show(message: string, tone: ToastTone = 'error', action?: ToastAction): void {
    this.current = { message, tone, action };
    this.resume();
  }

  /** Reports a caught error, using the fallback text if it is not an Error. */
  showError(err: unknown, fallback: string): void {
    const tone = err instanceof CancelledError ? 'info' : 'error';
    this.show(err instanceof Error ? err.message : fallback, tone);
  }

  dismiss(): void {
    clearTimeout(this.#timer);
    this.current = null;
  }

  /** Keeps the message open, for example while the pointer or focus is on it. */
  pause(): void {
    clearTimeout(this.#timer);
  }

  resume(): void {
    clearTimeout(this.#timer);
    const duration = this.current?.action ? DURATION_WITH_ACTION_MS : DURATION_MS;
    this.#timer = setTimeout(() => (this.current = null), duration);
  }
}

/** Only used from event handlers, so the server never writes to this shared instance. */
export const toasts = new ToastStore();
