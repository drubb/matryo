<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { apiRequest } from '#lib/api.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';
  import { formatTime } from '#lib/time.js';
  import type { BackupInfo, BackupTask } from '#lib/types.js';

  let {
    backup,
    onStarted,
    onClose,
  }: {
    /** The dialog is open while there is one. */
    backup: BackupInfo | null;
    onStarted: (task: BackupTask) => void;
    onClose: () => void;
  } = $props();

  const uid = $props.id();
  let dialogEl = $state<HTMLDialogElement | null>(null);
  let currentPassword = $state('');
  let saveBackup = $state(true);
  let busy = $state(false);
  let error = $state('');

  let time = $derived(backup?.createdAt ? formatTime(backup.createdAt) : (backup?.name ?? ''));

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => {
      if (el.open) el.close();
    });
  });

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    if (backup && !el.open) {
      currentPassword = '';
      saveBackup = true;
      error = '';
      el.showModal();
    } else if (!backup && el.open) {
      el.close();
    }
  });

  async function restore(e: SubmitEvent) {
    e.preventDefault();
    if (!backup || busy) return;
    busy = true;
    error = '';
    try {
      const url = `/api/admin/backups/${encodeURIComponent(backup.name)}/restore`;
      const body = JSON.stringify({ currentPassword, saveBackup });
      onStarted(await apiRequest<BackupTask>(url, { method: 'POST', body }));
      dialogEl?.close();
    } catch (err) {
      error = err instanceof Error ? err.message : m.something_went_wrong();
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dialogEl}
  aria-labelledby="{uid}-title"
  onclose={onClose}
  {...{ closedby: 'any' } as Record<string, string>}
>
  <form class="space-y-4 p-6" onsubmit={restore}>
    <h1 id="{uid}-title" class="text-lg font-semibold text-[var(--text-primary)]">
      {m.restore_this_backup_question()}
    </h1>
    <ul
      class="list-disc space-y-1 pl-5 text-sm leading-relaxed wrap-anywhere text-[var(--text-primary)]"
    >
      <li>{m.everything_since_the_backup_is_lost({ time })}</li>
      <li>{m.old_accounts_and_tokens_work_again()}</li>
      <li>{m.everyone_else_has_to_sign_in_again()}</li>
    </ul>

    <div class="flex items-start gap-2 text-xs">
      <input
        id="{uid}-saveBackup"
        type="checkbox"
        bind:checked={saveBackup}
        disabled={busy}
        aria-describedby="{uid}-saveBackup-hint"
        class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-[var(--border)]"
      />
      <div class="min-w-0">
        <label for="{uid}-saveBackup" class="cursor-pointer font-medium text-[var(--text-primary)]">
          {m.save_a_backup_first()}
        </label>
        <p id="{uid}-saveBackup-hint" class="text-[var(--text-secondary)]">
          {m.the_only_way_back_to_the_current_data()}
        </p>
      </div>
    </div>

    <div>
      <label
        for="{uid}-password"
        class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
      >
        {m.current_password()}
      </label>
      <input
        id="{uid}-password"
        type="password"
        bind:value={currentPassword}
        disabled={busy}
        autocomplete="current-password"
        required
        maxlength="256"
        class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
      />
    </div>

    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}

    <div class="flex flex-wrap items-center justify-end gap-2.5">
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
      >
        {m.cancel()}
      </button>
      <button
        type="submit"
        disabled={busy || !currentPassword}
        class="cursor-pointer rounded-lg bg-[var(--danger)] px-4 py-2 text-sm font-medium text-[var(--danger-text)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {m.restore_backup()}
      </button>
    </div>
  </form>
</dialog>
