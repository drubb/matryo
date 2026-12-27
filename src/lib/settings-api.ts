import { m } from '#lib/paraglide/messages.js';
import { invalidateAll } from '$app/navigation';
import { apiRequest } from './api.js';
import { toasts } from './toast.svelte.js';
import type { AppSettings } from './types.js';

/** Saves preferences of the user, and updates everything on the page that depends on them. */
export async function saveSettings(changes: Partial<AppSettings>): Promise<void> {
  await apiRequest<AppSettings>('/api/settings', {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
  toasts.show(m.settings_saved(), 'success');
  await invalidateAll();
}
