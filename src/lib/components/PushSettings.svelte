<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { apiRequest } from '#lib/api.js';
  import { forgetPush, pushSupport, turnOnPush, type PushSupport } from '#lib/push.js';
  import { formatDay } from '#lib/time.js';
  import type { PushDevice } from '#lib/types.js';

  let { userId }: { userId: number } = $props();

  const HINTS: Record<Exclude<PushSupport, 'supported'>, string> = {
    insecure: m.push_messages_need_an_address_with_https(),
    'needs-app': m.on_an_iphone_or_ipad_add_matryo(),
    unsupported: m.this_browser_does_not_support_push_messages(),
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
      error = err instanceof Error ? err.message : m.failed_to_load_the_devices();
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
      error = err instanceof Error ? err.message : m.failed_to_change_push_messages();
    } finally {
      busy = false;
    }
  }

  const turnOn = () =>
    run(async () => {
      status = m.waiting_for_your_browser();
      const result = await turnOnPush(publicKey, userId);
      if (result) {
        devices = result;
        status = m.push_messages_are_on_for_this_device();
      } else {
        status = '';
        error = m.your_browser_blocks_messages_from_this_address();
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
      status = device.isCurrent
        ? m.push_messages_are_off_for_this_device()
        : m.push_messages_are_off_for_name({ name: device.name });
      // The button is gone together with the device
      document.getElementById('push-toggle')?.focus();
    });

  const buttonClass =
    'shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]';
</script>

<section class="space-y-3 border-t border-[var(--border)] pt-5 first:border-t-0 first:pt-0">
  <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div class="min-w-0 flex-1 basis-56">
      <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.push_messages()}</h2>
      <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
        {m.show_new_items_of_the_inbox_on()}
      </p>
    </div>
    {#if support === 'supported'}
      <button
        id="push-toggle"
        type="button"
        onclick={() => (current ? remove(current) : turnOn())}
        class={buttonClass}
      >
        {current ? m.turn_off() : m.turn_on()}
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
              {device.name}{device.isCurrent ? m.this_device() : ''}
            </p>
            <p class="text-xs text-[var(--text-secondary)]">
              {m.since_day({ day: formatDay(device.createdAt) })}
            </p>
          </div>
          {#if !device.isCurrent || support !== 'supported'}
            <button
              type="button"
              onclick={() => remove(device)}
              aria-label={m.remove_name({ name: device.name })}
              class={buttonClass}
            >
              {m.remove()}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
