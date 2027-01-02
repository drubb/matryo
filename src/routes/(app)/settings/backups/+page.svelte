<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { onMount } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import { LoaderCircle, RotateCcw, Trash2 } from '@lucide/svelte';
  import { ApiError, apiRequest } from '#lib/api.js';
  import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
  import RestoreBackupDialog from '#lib/components/RestoreBackupDialog.svelte';
  import { formatFileSize } from '#lib/file-size.js';
  import { formatTime } from '#lib/time.js';
  import type { BackupInfo, BackupOverview, BackupTask } from '#lib/types.js';

  const ASK_AGAIN_MS = 1500;

  let overview = $state.raw<BackupOverview | null>(null);
  /** The task that this page has seen running, so that it can tell about its end. */
  let watched = $state.raw<BackupTask | null>(null);
  let restoring = $state.raw<BackupInfo | null>(null);
  let deleting = $state.raw<BackupInfo | null>(null);
  let busy = $state(false);
  let error = $state('');
  let status = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Only the answer to the last question counts. Older ones do not know about a new task. */
  let question = 0;
  let hasLeft = false;

  let isRunning = $derived(watched !== null);

  onMount(() => {
    void load();
    return () => {
      hasLeft = true;
      question++;
      clearTimeout(timer);
    };
  });

  async function load() {
    clearTimeout(timer);
    if (hasLeft) return;
    const current = ++question;
    try {
      const answer = await apiRequest<BackupOverview>('/api/admin/backups');
      if (current !== question) return;
      overview = answer;
      const { task } = overview;
      if (task?.status === 'running') watched = task;
      else if (watched) await finish(watched, task);
    } catch (err) {
      if (current !== question) return;
      // Signed out, so asking again would only disturb the next sign-in
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) watched = null;
      // The server can be busy for a moment, so a running task is asked for again
      if (!watched) error = messageOf(err);
    }
    if (watched && !hasLeft) timer = setTimeout(load, ASK_AGAIN_MS);
  }

  async function finish(seen: BackupTask, task: BackupTask | null) {
    watched = null;
    if (task?.id !== seen.id) {
      error = m.the_server_was_restarted_check_the_list();
    } else if (task.status === 'failed') {
      error = task.error ?? m.something_went_wrong();
    } else if (task.kind === 'create') {
      status = m.the_backup_was_saved({ name: task.backup ?? '' });
    } else {
      status = task.backup
        ? m.the_backup_was_restored_the_old_data_is_in({ name: task.backup })
        : m.the_backup_was_restored();
      if (!task.isComplete) error = m.some_files_could_not_be_restored_or_removed();
      // Everything around this page comes from the backup now
      await invalidateAll();
    }
  }

  function messageOf(err: unknown): string {
    return err instanceof Error ? err.message : m.something_went_wrong();
  }

  function watch(task: BackupTask) {
    error = '';
    status = '';
    watched = task;
    question++;
    clearTimeout(timer);
    if (!hasLeft) timer = setTimeout(load, ASK_AGAIN_MS / 3);
  }

  async function create() {
    if (busy || isRunning) return;
    busy = true;
    try {
      watch(await apiRequest<BackupTask>('/api/admin/backups', { method: 'POST' }));
    } catch (err) {
      error = messageOf(err);
    } finally {
      busy = false;
    }
  }

  async function remove() {
    const backup = deleting;
    deleting = null;
    if (!backup || busy) return;
    busy = true;
    error = '';
    status = '';
    try {
      await apiRequest(`/api/admin/backups/${encodeURIComponent(backup.name)}`, {
        method: 'DELETE',
      });
      status = m.the_backup_was_deleted();
    } catch (err) {
      error = messageOf(err);
    } finally {
      busy = false;
    }
    await load();
  }

  const KINDS: Record<BackupInfo['kind'], () => string> = {
    scheduled: m.scheduled_backup,
    manual: m.manual_backup,
    'before-reset': m.before_a_reset,
    'before-restore': m.before_a_restore,
    'before-import': m.before_an_import,
    'before-update': m.before_an_update,
  };
  const PROBLEMS: Record<Exclude<BackupInfo['state'], 'complete'>, () => string> = {
    saving: m.backup_is_still_being_saved,
    partial: m.backup_is_not_complete,
    'database-only': m.backup_has_only_the_database,
    newer: m.backup_is_from_a_newer_version,
    damaged: m.backup_is_damaged,
  };

  const timeOf = (backup: BackupInfo) =>
    backup.createdAt ? formatTime(backup.createdAt) : backup.name;
  const describe = (backup: BackupInfo) =>
    [KINDS[backup.kind](), ...(backup.size === null ? [] : [formatFileSize(backup.size)])].join(
      ' · ',
    );

  const iconButtonClass =
    'cursor-pointer rounded-lg p-1.5 text-[var(--text-secondary)] transition-colors disabled:cursor-not-allowed disabled:opacity-50';
</script>

<section class="space-y-4">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.backups()}</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">{m.a_backup_has_the_data_of_all()}</p>
  </div>

  <div class="space-y-2">
    <button
      type="button"
      disabled={busy || isRunning}
      onclick={create}
      class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      {m.create_backup_now()}
    </button>
    <div role="status" class="text-xs wrap-anywhere text-[var(--text-primary)] empty:hidden">
      {#if watched}
        <p class="flex items-center gap-1.5">
          <LoaderCircle class="h-3.5 w-3.5 shrink-0 animate-spin" />
          {watched.kind === 'create' ? m.saving_a_backup() : m.restoring_a_backup()}
        </p>
      {:else if status}
        <p>{status}</p>
      {/if}
    </div>
    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}
  </div>

  {#if overview}
    <div class="space-y-1 text-xs wrap-anywhere text-[var(--text-secondary)]">
      <p>
        <ParaglideMessage
          message={m.new_backups_are_stored_in_folder}
          inputs={{ folder: overview.folder }}
        >
          {#snippet code({ children })}<code class="rounded bg-[var(--bg-muted)] px-1 font-mono">
              {@render children?.()}
            </code>{/snippet}
        </ParaglideMessage>
      </p>
      <p>
        {#if overview.schedule}
          {m.a_backup_is_saved_every_count_hours({ count: overview.schedule.hours })}
          {m.the_newest_count_scheduled_backups_stay({ count: overview.schedule.keep })}
        {:else}
          <ParaglideMessage message={m.there_are_no_scheduled_backups} inputs={{}}>
            {#snippet code({ children })}<code class="rounded bg-[var(--bg-muted)] px-1 font-mono">
                {@render children?.()}
              </code>{/snippet}
          </ParaglideMessage>
        {/if}
      </p>
    </div>

    {#if !overview.isComplete}
      <p class="text-xs text-[var(--danger)]">{m.a_folder_with_backups_cannot_be_read()}</p>
    {/if}

    {#if overview.backups.length === 0}
      <p class="text-sm text-[var(--text-secondary)]">{m.there_are_no_backups_yet()}</p>
    {:else}
      <ul aria-label={m.backups()} class="space-y-2">
        {#each overview.backups as backup (backup.name)}
          <li
            class="flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2"
            data-backup={backup.name}
          >
            <div class="min-w-0 flex-1" title={backup.name}>
              <p class="text-sm font-medium wrap-anywhere text-[var(--text-primary)]">
                {timeOf(backup)}
              </p>
              <p class="text-xs text-[var(--text-secondary)]">{describe(backup)}</p>
              {#if backup.state !== 'complete'}
                <p class="text-xs text-[var(--text-secondary)]">{PROBLEMS[backup.state]()}</p>
              {/if}
            </div>
            {#if backup.state === 'complete'}
              <button
                type="button"
                disabled={busy || isRunning}
                onclick={() => (restoring = backup)}
                aria-label={m.restore_backup_from_time({ time: timeOf(backup) })}
                title={m.restore_backup()}
                class="{iconButtonClass} hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
              >
                <RotateCcw class="h-4 w-4" />
              </button>
            {/if}
            {#if backup.state !== 'saving'}
              <button
                type="button"
                disabled={busy || isRunning}
                onclick={() => (deleting = backup)}
                aria-label={m.delete_backup_from_time({ time: timeOf(backup) })}
                title={m.delete_backup()}
                class="{iconButtonClass} hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {:else if !error}
    <p class="text-sm text-[var(--text-secondary)]">{m.loading()}</p>
  {/if}
</section>

<RestoreBackupDialog backup={restoring} onStarted={watch} onClose={() => (restoring = null)} />

<ConfirmDialog
  open={deleting !== null}
  title={m.delete_this_backup_question()}
  message={m.the_backup_from_time_cannot_be_brought_back({
    time: deleting ? timeOf(deleting) : '',
  })}
  confirmLabel={m.delete_backup()}
  destructive
  onConfirm={remove}
  onCancel={() => (deleting = null)}
/>
