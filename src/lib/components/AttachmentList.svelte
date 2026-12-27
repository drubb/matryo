<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { onDestroy, tick } from 'svelte';
  import { Download, LoaderCircle, Paperclip, Trash2 } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { formatFileSize } from '#lib/file-size.js';
  import { liveUpdates } from '#lib/live.js';
  import { formatTime } from '#lib/time.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { Attachment } from '#lib/types.js';

  let {
    entryId,
    canWrite,
    uploading = $bindable(false),
    onCountChanged,
  }: {
    entryId: string;
    canWrite: boolean;
    /** True while a file is on its way to the server. */
    uploading?: boolean;
    onCountChanged: (count: number) => void;
  } = $props();

  const uid = $props.id();
  let attachments = $state.raw<Attachment[] | null>(null);
  let maxBytes = $state(0);
  let waiting = $state.raw<File[]>([]);
  let removed = $state.raw<Attachment | null>(null);
  let busy = $state(false);
  let errors = $state.raw<string[]>([]);
  let announcement = $state('');
  let inputEl = $state<HTMLInputElement | null>(null);
  let addEl = $state<HTMLButtonElement | null>(null);
  let undoEl = $state<HTMLButtonElement | null>(null);
  let isClosed = false;

  let path = $derived(`/api/entries/${encodeURIComponent(entryId)}/attachments`);
  let canAdd = $derived(canWrite && maxBytes > 0);

  $effect(() => {
    uploading = waiting.length > 0;
  });
  onDestroy(() => (isClosed = true));

  function show(next: Attachment[]) {
    attachments = next;
    onCountChanged(next.length);
  }

  /** Once the dialog is closed, nobody would see an error in it. */
  function report(err: unknown, fallback: string) {
    if (isClosed) toasts.showError(err, fallback);
    else errors = [...errors, err instanceof Error ? err.message : fallback];
  }

  async function load(url: string) {
    try {
      const res = await apiRequest<{ attachments: Attachment[]; maxBytes: number }>(url);
      if (url !== path) return;
      maxBytes = res.maxBytes;
      show(res.attachments);
    } catch (err) {
      report(err, m.failed_to_load_the_files());
    }
  }

  $effect(() => {
    const url = path;
    void load(url);
    return liveUpdates.onDetails(entryId, () => void load(url));
  });

  /** Sends files one after the other. Also called for files dropped or pasted into the dialog. */
  export async function add(files: File[]): Promise<void> {
    if (!canAdd || files.length === 0) return;
    errors = [];
    removed = null;
    const isRunning = waiting.length > 0;
    waiting = [...waiting, ...files];
    if (isRunning) return;
    let count = 0;
    while (waiting.length > 0) {
      const [file] = waiting;
      announcement = m.uploading_name({ name: file.name });
      try {
        if (file.size > maxBytes) {
          throw new Error(
            m.name_is_larger_than_size({ name: file.name, size: formatFileSize(maxBytes) }),
          );
        }
        if (file.size === 0) throw new Error(m.name_is_empty_or_a_folder({ name: file.name }));
        const added = await apiRequest<Attachment>(path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name),
          },
          body: file,
        });
        // An update from the server may have brought it in already
        show([...(attachments ?? []).filter((a) => a.id !== added.id), added]);
        count += 1;
      } catch (err) {
        report(err, m.failed_to_upload_name({ name: file.name }));
      }
      waiting = waiting.slice(1);
    }
    announcement = count === 0 ? '' : m.count_files_added({ count });
  }

  function chooseFiles(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    void add(files);
  }

  async function run(change: () => Promise<void>, failure: string) {
    if (busy) return;
    busy = true;
    errors = [];
    try {
      await change();
    } catch (err) {
      report(err, failure);
    } finally {
      busy = false;
    }
  }

  const remove = (attachment: Attachment) =>
    run(async () => {
      await apiRequest(`/api/attachments/${attachment.id}`, { method: 'DELETE' });
      show((attachments ?? []).filter((a) => a.id !== attachment.id));
      announcement = '';
      removed = attachment;
      await tick();
      undoEl?.focus();
    }, m.failed_to_remove_the_file());

  const undo = () =>
    run(async () => {
      if (!removed) return;
      await apiRequest(`/api/attachments/${removed.id}/restore`, { method: 'POST' });
      removed = null;
      announcement = m.the_file_is_back();
      await load(path);
      await tick();
      addEl?.focus();
    }, m.failed_to_restore_the_file());

  // "Undo" is never disabled, since it gets the focus while the change is still being finished
  const iconButtonClass =
    'inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-muted)] disabled:opacity-50';
</script>

{#if canWrite || attachments?.length || errors.length > 0}
  <!-- Positioned, so the hidden status text cannot make the dialog around it scroll. -->
  <section class="relative space-y-2" aria-labelledby={`${uid}-heading`}>
    <h2 id={`${uid}-heading`} class="text-xs font-medium text-[var(--text-secondary)]">
      {m.files()}{attachments?.length ? ` (${attachments.length})` : ''}
    </h2>
    {#if attachments?.length}
      <ul
        class="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--bg-app)]"
      >
        {#each attachments as attachment (attachment.id)}
          <li class="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
            <a
              href={`/api/attachments/${attachment.id}`}
              download={attachment.name}
              title={m.download_name({ name: attachment.name })}
              class="group flex min-w-0 flex-1 items-center gap-2 rounded text-sm text-[var(--text-primary)] hover:text-[var(--accent)]"
            >
              <Download class="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
              <span class="sr-only">{m.download()}</span>
              <span class="min-w-0 flex-1">
                <span class="block truncate group-hover:underline">{attachment.name}</span>
                <span class="block text-xs text-[var(--text-secondary)]">
                  {m.size_added_time({
                    size: formatFileSize(attachment.size),
                    time: formatTime(attachment.createdAt),
                  })}
                </span>
              </span>
            </a>
            {#if canWrite}
              <button
                type="button"
                disabled={busy}
                onclick={() => remove(attachment)}
                aria-label={m.remove_name({ name: attachment.name })}
                title={m.remove()}
                class="{iconButtonClass} hover:text-[var(--danger)]"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if removed}
      <p class="flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-secondary)]">
        <span class="wrap-anywhere">{m.removed_name({ name: removed.name })}</span>
        <button
          bind:this={undoEl}
          type="button"
          onclick={undo}
          class="cursor-pointer rounded font-semibold text-[var(--accent)] underline underline-offset-2"
        >
          {m.undo()}
        </button>
      </p>
    {/if}
    {#each errors as error, index (index)}
      <p role="alert" class="text-xs wrap-anywhere text-[var(--danger)]">{error}</p>
    {/each}
    {#if waiting.length > 0}
      <p class="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
        <LoaderCircle class="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span class="truncate">
          {waiting.length > 1
            ? m.uploading_name_and_count_more({ name: waiting[0].name, count: waiting.length - 1 })
            : m.uploading_name_ellipsis({ name: waiting[0].name })}
        </span>
      </p>
    {/if}
    {#if canAdd}
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          bind:this={addEl}
          type="button"
          onclick={() => inputEl?.click()}
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
        >
          <Paperclip class="h-3.5 w-3.5" />
          {m.attach_files()}
        </button>
        <span class="text-xs text-[var(--text-secondary)]">
          {m.or_drop_them_here({ size: formatFileSize(maxBytes) })}
        </span>
        <input
          bind:this={inputEl}
          type="file"
          multiple
          class="hidden"
          data-attachment-input
          onchange={chooseFiles}
        />
      </div>
    {:else if canWrite && attachments && maxBytes === 0}
      <p class="text-xs text-[var(--text-secondary)]">
        {m.attaching_files_is_turned_off_sentence()}
      </p>
    {/if}
    <p class="sr-only" role="status">{announcement}</p>
  </section>
{/if}
