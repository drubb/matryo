import { m } from '#lib/paraglide/messages.js';
import { apiRequest } from './api.js';
import type { PushDevice } from './types.js';

/** Who turned on messages in this browser. Others who sign in here have to do that themselves. */
const KEY_USER = 'matryo-push-user';
/** Set by the sign-in page, for the first page after it. */
const KEY_SIGNED_IN = 'matryo-signed-in';

const SUBSCRIBE_TIMEOUT_MS = 20_000;
const UNSUBSCRIBE_TIMEOUT_MS = 2000;

export type PushSupport = 'supported' | 'insecure' | 'needs-app' | 'unsupported';

/** Finds out whether this browser can show push messages, and otherwise why not. */
export async function pushSupport(): Promise<PushSupport> {
  if (!window.isSecureContext) return 'insecure';
  const isAvailable =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!isAvailable) return /iPhone|iPad/.test(navigator.userAgent) ? 'needs-app' : 'unsupported';
  // There is none during development
  return (await navigator.serviceWorker.getRegistration()) ? 'supported' : 'unsupported';
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager?.getSubscription()) ?? null;
}

async function register(subscription: PushSubscription, isSilent: boolean): Promise<PushDevice[]> {
  const { endpoint, keys } = subscription.toJSON();
  const { devices } = await apiRequest<{ devices: PushDevice[] }>('/api/push/devices', {
    method: 'POST',
    body: JSON.stringify({ endpoint, keys, isSilent }),
  });
  return devices;
}

/** Asks for permission and turns on messages. Returns null if the user refuses. */
export async function turnOnPush(publicKey: string, userId: number): Promise<PushDevice[] | null> {
  if ((await Notification.requestPermission()) !== 'granted') return null;
  // One from before may belong to another key, for example of a server that was set up again.
  await (await currentSubscription())?.unsubscribe();
  const { pushManager } = await navigator.serviceWorker.ready;
  // Some browsers never answer, for example Chromium without access to the push service of Google.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const subscription = await Promise.race([
    pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }),
    new Promise<never>((_, reject) => {
      const message = m.the_push_service_of_your_browser_does();
      timer = setTimeout(() => reject(new Error(message)), SUBSCRIBE_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  const devices = await register(subscription, false);
  localStorage.setItem(KEY_USER, String(userId));
  return devices;
}

/** Ends messages in this browser, whether or not the server knows about it. */
export async function forgetPush(): Promise<void> {
  try {
    localStorage.removeItem(KEY_USER);
    // Signing out must not wait for a push service that does not answer
    await Promise.race([
      currentSubscription().then((subscription) => subscription?.unsubscribe()),
      new Promise((resolve) => setTimeout(resolve, UNSUBSCRIBE_TIMEOUT_MS)),
    ]);
  } catch {
    // The server sends no more messages without the session anyway
  }
}

export function rememberSignIn(): void {
  try {
    sessionStorage.setItem(KEY_SIGNED_IN, 'yes');
  } catch {
    // Messages have to be turned on again
  }
}

/**
 * Messages end with the session. If it was not ended on purpose, they continue once the same person
 * has signed in again.
 */
export async function resumePush(userId: number): Promise<void> {
  try {
    const hasSignedIn = sessionStorage.getItem(KEY_SIGNED_IN) !== null;
    sessionStorage.removeItem(KEY_SIGNED_IN);
    const lastUser = localStorage.getItem(KEY_USER);
    if (lastUser === null) return;
    const subscription = await currentSubscription();
    if (lastUser !== String(userId) || !subscription) return await forgetPush();
    const { devices } = await apiRequest<{ devices: PushDevice[] }>('/api/push');
    if (devices.some((d) => d.isCurrent)) return;
    if (hasSignedIn) await register(subscription, true);
    // Removed from another device
    else await forgetPush();
  } catch {
    // The next page tries again, or the user turns messages on in the settings
  }
}
