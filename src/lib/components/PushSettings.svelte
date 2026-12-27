<script lang="ts">
  import { apiRequest } from '#lib/api.js';
  import { forgetPush, pushSupport, turnOnPush, type PushSupport } from '#lib/push.js';
  import { formatDay } from '#lib/time.js';
  import type { PushDevice } from '#lib/types.js';

  let { userId }: { userId: number } = $props();

  const HINTS: Record<Exclude<PushSupport, 'supported'>, string> = {
    insecure: 'Push messages need an address with HTTPS.',
    'needs-app':
      'On an iPhone or iPad, add Matryo to the Home Screen first. Then turn messages on in the app.',
    unsupported: 'This browser does not support push messages.',
  };

  let support = $state<PushSupport | null>(null);
  let publicKey = $state('');
  let devices = $state.raw<PushDevice[]>([]);
  let busy = $state(false);
  let error = $state('');
  let status = $state('');

  let current = $derived(devices.find((d) => d.isCurrent));

  $effect(() => {
    void load();
  });

  async function load() {
    try {
      const [state, info] = await Promise.all([
        pushSupport(),
        apiRequest<{ publicKey: string; devices: PushDevice[] }>('/api/push'),
      ]);
      ({ publicKey, devices } = info);
      support = state;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to load the devices';
    }
  }

  async function run(change: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = '';
    status = '';
    try {
      await change();
    } catch (err) {
      status = '';
      error = err instanceof Error ? err.message : 'Failed to change push messages';
    } finally {
      busy = false;
    }
  }

  const turnOn = () =>
    run(async () => {
      status = 'Waiting for your browser…';
      const result = await turnOnPush(publicKey, userId);
      if (result) {
        devices = result;
        status = 'Push messages are on for this device';
      } else {
        status = '';
        error =
          'Your browser blocks messages from this address. You can allow them in its settings.';
      }
    });

  const remove = (device: PushDevice) =>
    run(async () => {
      const res = await apiRequest<{ devices: PushDevice[] }>(
        `/api/push/devices/${encodeURIComponent(device.id)}`,
        { method: 'DELETE' },
      );
      if (device.isCurrent) await forgetPush();
      devices = res.devices;
      status = `Push messages are off for ${device.isCurrent ? 'this device' : device.name}`;
      // The button is gone together with the device
      document.getElementById('push-toggle')?.focus();
    });

  const buttonClass =
    'shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]';
</script>

<section class="space-y-3 border-t border-[var(--border)] pt-5 first:border-t-0 first:pt-0">
  <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div class="min-w-0 flex-1 basis-56">
      <h2 class="text-sm font-semibold text-[var(--text-primary)]">Push messages</h2>
      <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
        Show new items of the inbox on this device, also while Matryo is closed.
      </p>
    </div>
    {#if support === 'supported'}
      <button
        id="push-toggle"
        type="button"
        onclick={() => (current ? remove(current) : turnOn())}
        class={buttonClass}
      >
        {current ? 'Turn off' : 'Turn on'}
      </button>
    {/if}
  </div>
  {#if support && support !== 'supported'}
    <p class="text-xs text-[var(--text-secondary)]">{HINTS[support]}</p>
  {/if}
  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}
  <p role="status" class="text-xs text-[var(--text-secondary)] empty:hidden">{status}</p>
  {#if devices.length > 0}
    <ul class="space-y-2">
      {#each devices as device (device.id)}
        <li
          class="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2"
        >
          <div class="min-w-0">
            <p class="text-sm font-medium wrap-anywhere text-[var(--text-primary)]">
              {device.name}{device.isCurrent ? ' (this device)' : ''}
            </p>
            <p class="text-xs text-[var(--text-secondary)]">Since {formatDay(device.createdAt)}</p>
          </div>
          {#if !device.isCurrent || support !== 'supported'}
            <button
              type="button"
              onclick={() => remove(device)}
              aria-label={`Remove ${device.name}`}
              class={buttonClass}
            >
              Remove
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
