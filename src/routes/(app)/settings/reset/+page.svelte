<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { TriangleAlert } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';

  let { data } = $props();

  const uid = $props.id();
  const DEFAULTS = {
    saveBackup: true,
    deleteUsers: false,
    deleteTokens: false,
    deleteBackups: false,
  };
  let options = $state({ ...DEFAULTS });
  let savesBackup = $derived(options.saveBackup && !options.deleteBackups);
  let currentPassword = $state('');
  let isConfirming = $state(false);
  let busy = $state(false);
  let error = $state('');
  let status = $state('');

  const CHOICES = [
    {
      key: 'deleteUsers',
      label: m.all_other_accounts(),
      hint: m.other_people_keep_their_account_otherwise(),
    },
    {
      key: 'deleteTokens',
      label: m.api_tokens_and_the_key_for_trello(),
      hint: m.calendar_feeds_and_imports_stop_working(),
    },
    {
      key: 'deleteBackups',
      label: m.all_backups_on_this_server(),
      hint: m.backups_contain_the_old_data(),
    },
  ] as const;

  /** Everything that will be deleted, with numbers, so that nobody overlooks a wrong choice. */
  let details = $derived.by(() => {
    const { entries, otherUsers, invites, tokens, hasTrelloKey, backups } = data.counts;
    const list = [m.count_entries_of_all_accounts({ count: entries })];
    if (options.deleteUsers) {
      list.push(m.count_other_accounts({ count: otherUsers }));
      if (invites > 0) list.push(m.count_open_invites({ count: invites }));
    }
    if (options.deleteTokens) {
      list.push(m.count_api_tokens({ count: tokens }));
      if (hasTrelloKey) list.push(m.the_api_key_for_trello());
    }
    if (options.deleteBackups) list.push(m.count_backups({ count: backups }));
    return list;
  });

  // Not `busy`, which would take the focus away from the password
  let isAsking = false;

  async function ask(e: SubmitEvent) {
    e.preventDefault();
    if (busy || isAsking) return;
    error = '';
    status = '';
    isAsking = true;
    try {
      // The numbers may have changed since the page was opened
      await invalidateAll();
      isConfirming = true;
    } finally {
      isAsking = false;
    }
  }

  async function reset() {
    isConfirming = false;
    if (busy) return;
    busy = true;
    try {
      const { isComplete, backup } = await apiRequest<{
        isComplete: boolean;
        backup: string | null;
      }>('/api/admin/reset', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, ...options, saveBackup: savesBackup }),
      });
      status = backup
        ? m.matryo_was_reset_the_backup_is_in_folder({ folder: backup })
        : m.matryo_was_reset();
      if (!isComplete) error = m.some_old_data_is_left_on_the_disk();
      currentPassword = '';
      options = { ...DEFAULTS };
      await invalidateAll();
    } catch (err) {
      error = err instanceof Error ? err.message : m.something_went_wrong();
    } finally {
      busy = false;
    }
  }
</script>

<section class="space-y-4">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.reset_matryo()}</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.empty_this_server_and_start_again()}
    </p>
  </div>

  <form
    class="space-y-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--bg-surface)] p-4"
    onsubmit={ask}
  >
    <div class="flex gap-2.5 rounded-lg bg-[var(--danger-soft)] p-3">
      <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
      <div class="min-w-0 space-y-1 text-xs leading-relaxed text-[var(--text-primary)]">
        <p class="font-semibold">{m.danger_all_data_will_be_deleted()}</p>
        <p>
          <ParaglideMessage message={m.a_reset_deletes_the_boards_of_all_accounts} inputs={{}}>
            {#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}
          </ParaglideMessage>
        </p>
      </div>
    </div>

    <fieldset class="min-w-0 space-y-2.5" disabled={busy}>
      <legend class="mb-2 text-xs font-medium text-[var(--text-secondary)]">
        {m.also_delete()}
      </legend>
      {#each CHOICES as { key, label, hint } (key)}
        <div class="flex items-start gap-2 text-xs">
          <input
            id="{uid}-{key}"
            type="checkbox"
            bind:checked={options[key]}
            aria-describedby="{uid}-{key}-hint"
            class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-[var(--border)]"
          />
          <div class="min-w-0">
            <label for="{uid}-{key}" class="cursor-pointer font-medium text-[var(--text-primary)]">
              {label}
            </label>
            <p id="{uid}-{key}-hint" class="text-[var(--text-secondary)]">{hint}</p>
          </div>
        </div>
      {/each}
    </fieldset>

    <div class="flex items-start gap-2 border-t border-[var(--border)] pt-4 text-xs">
      <input
        id="{uid}-saveBackup"
        type="checkbox"
        bind:checked={() => savesBackup, (checked) => (options.saveBackup = checked)}
        disabled={busy || options.deleteBackups}
        aria-describedby="{uid}-saveBackup-hint"
        class="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-[var(--border)]"
      />
      <div class="min-w-0">
        <label for="{uid}-saveBackup" class="cursor-pointer font-medium text-[var(--text-primary)]">
          {m.save_a_backup_first()}
        </label>
        <p id="{uid}-saveBackup-hint" class="text-[var(--text-secondary)]">
          {options.deleteBackups
            ? m.not_possible_if_all_backups_are_deleted()
            : m.the_backup_stays_on_this_server()}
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
    <p role="status" class="text-xs wrap-anywhere text-[var(--text-primary)] empty:hidden">
      {status}
    </p>

    <div class="flex justify-end">
      <button
        type="submit"
        disabled={busy || !currentPassword}
        class="cursor-pointer rounded-lg bg-[var(--danger)] px-4 py-1.5 text-sm font-medium text-[var(--danger-text)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? m.deleting() : m.reset_matryo()}
      </button>
    </div>
  </form>
</section>

<ConfirmDialog
  open={isConfirming}
  title={m.delete_all_data_question()}
  message={savesBackup
    ? m.this_will_be_deleted_from_host_after_a_backup({ host: page.url.host })
    : m.this_will_be_deleted_from_host_without_a_backup({ host: page.url.host })}
  {details}
  confirmLabel={m.delete_everything()}
  destructive
  onConfirm={reset}
  onCancel={() => (isConfirming = false)}
/>
