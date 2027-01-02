<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { invalidateAll } from '$app/navigation';
  import { Download, Upload } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import ContentImport from '#lib/components/ContentImport.svelte';
  import TrelloKeySettings from '#lib/components/TrelloKeySettings.svelte';
  import { formatFileSize } from '#lib/file-size.js';

  let { data } = $props();

  let importInputEl = $state<HTMLInputElement | null>(null);
  let pendingImport = $state.raw<{
    filename: string;
    body: string | File;
    type: string;
    description: string;
  } | null>(null);
  let importing = $state(false);
  let dataError = $state('');
  let dataSuccess = $state('');

  let sharedBoardCount = $derived(data.sharedBoardCount);
  let sharedTemplateCount = $derived(data.templates.filter((t) => t.isShared && !t.owner).length);

  async function handleImportFileSelected(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    dataError = '';
    dataSuccess = '';
    try {
      if (/\.zip$/i.test(file.name)) {
        // The server reads it, since it can be larger than the memory of the browser
        pendingImport = {
          filename: file.name,
          body: file,
          type: 'application/zip',
          description: formatFileSize(file.size),
        };
        return;
      }
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        version?: number;
        entries?: unknown[];
        columns?: unknown[];
        templates?: unknown[];
      };
      if (
        parsed?.version !== 1 ||
        !Array.isArray(parsed.entries) ||
        !Array.isArray(parsed.columns)
      ) {
        throw new Error(m.this_file_is_not_an_export_of());
      }
      pendingImport = {
        filename: file.name,
        body: text,
        type: 'application/json',
        description: [
          m.count_entries({ count: parsed.entries.length }),
          m.count_columns({ count: parsed.columns.length }),
          m.count_templates({ count: (parsed.templates ?? []).length }),
        ].join(', '),
      };
    } catch (err) {
      pendingImport = null;
      dataError =
        err instanceof Error && !(err instanceof SyntaxError)
          ? err.message
          : m.this_file_is_not_an_export_of();
    }
  }

  async function confirmImport() {
    if (!pendingImport || importing) return;
    importing = true;
    dataError = '';
    dataSuccess = '';
    try {
      const res = await apiRequest<{
        entries: number;
        columns: number;
        templates: number;
        importedUploads: number;
        importedFiles: number;
      }>('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': pendingImport.type },
        body: pendingImport.body,
      });
      dataSuccess = m.imported_summary({
        entries: res.entries,
        columns: res.columns,
        templates: res.templates,
        images: res.importedUploads,
        files: res.importedFiles,
      });
      pendingImport = null;
      await invalidateAll();
    } catch (err) {
      dataError = err instanceof Error ? err.message : m.import_failed();
    } finally {
      importing = false;
    }
  }
</script>

<section class="space-y-3">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.import_and_export()}</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      <ParaglideMessage message={m.export_your_boards_as_one_zip_file} inputs={{}}>
        {#snippet code({ children })}<code class="rounded bg-[var(--bg-muted)] px-1 font-mono">
            {@render children?.()}
          </code>{/snippet}{#snippet code2({ children })}<code
            class="rounded bg-[var(--bg-muted)] px-1 font-mono"
          >
            {@render children?.()}
          </code>{/snippet}
      </ParaglideMessage>
    </p>
  </div>

  <div class="flex flex-wrap items-center gap-2">
    <a
      href="/api/export?format=zip"
      download
      class="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]"
    >
      <Download class="h-3.5 w-3.5" />
      {m.export_zip()}
    </a>
    <button
      type="button"
      disabled={importing}
      onclick={() => importInputEl?.click()}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)] disabled:opacity-50"
    >
      <Upload class="h-3.5 w-3.5" />
      {m.import_zip_or_json()}
    </button>
    <input
      bind:this={importInputEl}
      type="file"
      accept="application/zip,.zip,application/json,.json"
      class="hidden"
      data-workspace-import
      onchange={handleImportFileSelected}
    />
  </div>

  {#if pendingImport}
    <div
      class="space-y-2.5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)]/60 p-3"
    >
      <p class="text-xs leading-relaxed text-[var(--text-primary)]">
        <ParaglideMessage
          message={m.replace_all_your_boards_cards_links_labels}
          inputs={{ filename: pendingImport.filename, description: pendingImport.description }}
        >
          {#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}
        </ParaglideMessage>
      </p>
      {#if sharedTemplateCount > 0}
        <p class="text-xs leading-relaxed font-semibold text-[var(--text-primary)]">
          {m.you_offer_count_templates({ count: sharedTemplateCount })}
        </p>
      {/if}
      {#if sharedBoardCount > 0}
        <p class="text-xs leading-relaxed font-semibold text-[var(--text-primary)]">
          {m.you_share_count_boards({ count: sharedBoardCount })}
        </p>
      {/if}
      {#if data.publicBoards.length > 0}
        <p class="text-xs leading-relaxed font-semibold text-[var(--text-primary)]">
          {m.count_public_links_stop_working({ count: data.publicBoards.length })}
        </p>
      {/if}
      <div class="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={importing}
          onclick={() => (pendingImport = null)}
          class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
        >
          {m.cancel()}
        </button>
        <button
          type="button"
          disabled={importing}
          onclick={confirmImport}
          class="cursor-pointer rounded-lg bg-[var(--danger)] px-3 py-1 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
        >
          {importing ? m.importing() : m.replace_import()}
        </button>
      </div>
    </div>
  {/if}

  {#if dataError}
    <p
      role="alert"
      class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
    >
      {dataError}
    </p>
  {/if}

  {#if dataSuccess}
    <p
      role="status"
      class="rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]"
    >
      {dataSuccess}
    </p>
  {/if}

  <ContentImport trelloApiKey={data.trelloApiKey} onImported={() => invalidateAll()} />
  {#if data.user.role === 'admin'}
    <TrelloKeySettings apiKey={data.trelloApiKey} />
  {/if}
</section>
