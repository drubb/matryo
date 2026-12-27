<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { Download, Upload } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import ContentImport from '#lib/components/ContentImport.svelte';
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
        throw new Error('This file is not an export of Matryo.');
      }
      pendingImport = {
        filename: file.name,
        body: text,
        type: 'application/json',
        description: `${parsed.entries.length} entries, ${parsed.columns.length} columns, ${(parsed.templates ?? []).length} templates`,
      };
    } catch (err) {
      pendingImport = null;
      dataError =
        err instanceof Error && !(err instanceof SyntaxError)
          ? err.message
          : 'This file is not an export of Matryo.';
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
      dataSuccess = `Imported ${res.entries} entries, ${res.columns} columns, ${res.templates} templates, ${res.importedUploads} images, and ${res.importedFiles} attached files.`;
      pendingImport = null;
      await invalidateAll();
    } catch (err) {
      dataError = err instanceof Error ? err.message : 'Import failed';
    } finally {
      importing = false;
    }
  }
</script>

<section class="space-y-3">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">Data &amp; backup</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      Export your boards as one ZIP file, including images and attached files. Before an import
      replaces your workspace, the server saves a copy of the database under <code
        class="rounded bg-[var(--bg-muted)] px-1 font-mono"
      >
        data/backups
      </code>. Files above the server's
      <code class="rounded bg-[var(--bg-muted)] px-1 font-mono">BODY_SIZE_LIMIT</code> are refused.
    </p>
  </div>

  <div class="flex flex-wrap items-center gap-2">
    <a
      href="/api/export?format=zip"
      download
      class="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)]"
    >
      <Download class="h-3.5 w-3.5" />
      Export ZIP
    </a>
    <button
      type="button"
      disabled={importing}
      onclick={() => importInputEl?.click()}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)] disabled:opacity-50"
    >
      <Upload class="h-3.5 w-3.5" />
      Import ZIP or JSON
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
        Replace all your boards, cards, links, labels, and templates with
        <strong>{pendingImport.filename}</strong> ({pendingImport.description})? Your account
        credentials and API tokens will not be changed.
      </p>
      {#if sharedTemplateCount > 0}
        <p class="text-xs leading-relaxed font-semibold text-[var(--text-primary)]">
          You offer {sharedTemplateCount}
          {sharedTemplateCount === 1 ? 'template' : 'templates'} to everyone. Imported templates are private
          until you make them available again.
        </p>
      {/if}
      {#if sharedBoardCount > 0}
        <p class="text-xs leading-relaxed font-semibold text-[var(--text-primary)]">
          You share {sharedBoardCount}
          {sharedBoardCount === 1 ? 'board' : 'boards'} with other people. They lose access, and you would
          have to share the imported boards again.
        </p>
      {/if}
      <div class="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={importing}
          onclick={() => (pendingImport = null)}
          class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)] disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={importing}
          onclick={confirmImport}
          class="cursor-pointer rounded-lg bg-[var(--danger)] px-3 py-1 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
        >
          {importing ? 'Importing…' : 'Replace & Import'}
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

  <ContentImport onImported={() => invalidateAll()} />
</section>
