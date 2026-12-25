<script lang="ts">
  import { Columns3, FileText, LayoutGrid, Link2, LoaderCircle, Plus, RefreshCw, X } from '@lucide/svelte';
  import type { BoardTemplate, EntryType, LinkPreview } from '#lib/types.js';
  import { apiRequest } from '#lib/api.js';
  import { stripQueryParams } from '#lib/url.js';

  let {
    templates = [],
    onCreate,
  }: {
    templates?: BoardTemplate[];
    onCreate: (payload: {
      type: EntryType;
      title: string;
      description: string;
      templateId?: string | null;
      url?: string | null;
      previewImage?: string | null;
      siteName?: string | null;
      embedUrl?: string | null;
    }) => Promise<void>;
  } = $props();

  let open = $state(false);
  let type = $state<EntryType>('card');
  let title = $state('');
  let description = $state('');
  let linkUrl = $state('');
  let removeQueryParams = $state(true);
  let previewImage = $state<string | null>(null);
  let siteName = $state<string | null>(null);
  let embedUrl = $state<string | null>(null);
  let fetchingPreview = $state(false);
  let previewError = $state('');
  let previewAttemptFailed = $state(false);
  let selectedTemplateId = $state<string>('');
  let submitting = $state(false);
  let inputEl = $state<HTMLInputElement | null>(null);
  let urlInputEl = $state<HTMLInputElement | null>(null);

  let selectedTemplate = $derived(
    templates.find((t) => t.id === selectedTemplateId) ?? null,
  );

  $effect(() => {
    if (!open) return;
    if (type === 'link' && urlInputEl) {
      urlInputEl.focus();
    } else if (inputEl) {
      inputEl.focus();
    }
  });

  $effect(() => {
    if (selectedTemplateId && !templates.some((t) => t.id === selectedTemplateId)) {
      selectedTemplateId = templates[0]?.id ?? '';
    }
  });

  function startOpen() {
    if (!selectedTemplateId && templates.length > 0) {
      selectedTemplateId = templates[0].id;
    }
    open = true;
  }

  function resetFields() {
    title = '';
    description = '';
    linkUrl = '';
    previewImage = null;
    siteName = null;
    embedUrl = null;
    previewError = '';
    previewAttemptFailed = false;
  }

  function cancel() {
    open = false;
    resetFields();
  }

  async function fetchPreview() {
    const rawUrl = linkUrl.trim();
    if (!rawUrl || fetchingPreview) return;
    fetchingPreview = true;
    previewError = '';
    previewAttemptFailed = false;
    try {
      const preview = await apiRequest<LinkPreview>('/api/links/preview', {
        method: 'POST',
        body: JSON.stringify({ url: rawUrl }),
      });
      title = preview.title;
      description = preview.description;
      previewImage = preview.previewImage;
      siteName = preview.siteName;
      embedUrl = preview.embedUrl;
    } catch (err) {
      previewError = err instanceof Error ? err.message : 'Failed to fetch link preview';
      previewAttemptFailed = true;
    } finally {
      fetchingPreview = false;
    }
  }

  function deriveSiteFromUrl(rawUrl: string): string | null {
    try {
      return new URL(rawUrl).hostname.replace(/^www\./, '');
    } catch {
      return null;
    }
  }

  function resolvedLinkUrl(raw: string): string {
    const clean = raw.trim();
    return removeQueryParams ? stripQueryParams(clean) : clean;
  }

  async function saveLinkWithoutPreview() {
    const cleanUrl = resolvedLinkUrl(linkUrl);
    if (!cleanUrl || submitting) return;
    submitting = true;
    try {
      const host = deriveSiteFromUrl(cleanUrl);
      await onCreate({
        type: 'link',
        title: title.trim() || host || cleanUrl,
        description,
        url: cleanUrl,
        previewImage,
        siteName: siteName || host,
        embedUrl,
      });
      resetFields();
      open = false;
    } finally {
      submitting = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (submitting) return;

    if (type === 'link') {
      const cleanUrl = resolvedLinkUrl(linkUrl);
      if (!cleanUrl) return;
      submitting = true;
      previewError = '';
      try {
        // Auto-fetch preview if user didn't click Fetch or enter a title yet
        if (!title.trim() && !previewAttemptFailed) {
          try {
            const preview = await apiRequest<LinkPreview>('/api/links/preview', {
              method: 'POST',
              body: JSON.stringify({ url: linkUrl.trim() }),
            });
            title = preview.title;
            description = description || preview.description;
            previewImage = preview.previewImage;
            siteName = preview.siteName;
            embedUrl = preview.embedUrl;
          } catch (err) {
            previewError = err instanceof Error ? err.message : 'Failed to fetch link preview';
            previewAttemptFailed = true;
            submitting = false;
            return;
          }
        }
        const host = deriveSiteFromUrl(cleanUrl);
        await onCreate({
          type: 'link',
          title: title.trim() || host || cleanUrl,
          description,
          url: cleanUrl,
          previewImage,
          siteName: siteName || host,
          embedUrl,
        });
        resetFields();
        open = false;
      } finally {
        submitting = false;
      }
      return;
    }

    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    submitting = true;
    try {
      await onCreate({
        type,
        title: cleanTitle,
        description,
        ...(type === 'board' ? { templateId: selectedTemplateId || null } : {}),
      });
      resetFields();
      open = false;
    } finally {
      submitting = false;
    }
  }
</script>

{#if !open}
  <button
    type="button"
    onclick={startOpen}
    title="Add entry"
    class="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card)]/70 hover:text-[var(--text-primary)]"
  >
    <Plus class="h-4 w-4" />
    Add entry
  </button>
{:else}
  <form
    onsubmit={submit}
    class="space-y-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-2.5 shadow-sm"
  >
    <div
      class="grid grid-cols-2 gap-1 rounded-lg bg-[var(--bg-muted)] p-0.5"
      role="group"
      aria-label="Entry type"
    >
      <button
        type="button"
        onclick={() => (type = 'card')}
        aria-pressed={type === 'card'}
        title="Card"
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'card'
          ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <FileText class="h-3 w-3" />
        Card
      </button>
      <button
        type="button"
        onclick={() => {
          type = 'board';
          if (!selectedTemplateId && templates.length > 0) {
            selectedTemplateId = templates[0].id;
          }
        }}
        aria-pressed={type === 'board'}
        title="Board"
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'board'
          ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <Columns3 class="h-3 w-3" />
        Board
      </button>
      <button
        type="button"
        onclick={() => (type = 'collection')}
        aria-pressed={type === 'collection'}
        title="Collection"
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'collection'
          ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <LayoutGrid class="h-3 w-3" />
        Collection
      </button>
      <button
        type="button"
        onclick={() => (type = 'link')}
        aria-pressed={type === 'link'}
        title="Link"
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'link'
          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <Link2 class="h-3 w-3" />
        Link
      </button>
    </div>

    {#if type === 'board'}
      <div>
        <select
          bind:value={selectedTemplateId}
          aria-label="Board template"
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)]"
        >
          <option value="">Empty board (no columns)</option>
          {#each templates as tpl (tpl.id)}
            <option value={tpl.id}>
              {tpl.name} ({tpl.columns.length} {tpl.columns.length === 1 ? 'column' : 'columns'})
            </option>
          {/each}
        </select>
        {#if selectedTemplate && selectedTemplate.columns.length > 0}
          <p class="mt-1 truncate px-0.5 text-xs text-[var(--text-muted)]">
            {selectedTemplate.columns.join(' · ')}
          </p>
        {/if}
      </div>
    {/if}

    {#if type === 'link'}
      <div class="flex items-center gap-1.5">
        <input
          bind:this={urlInputEl}
          bind:value={linkUrl}
          type="url"
          required
          aria-label="Link URL"
          placeholder="https://…"
          onkeydown={(e) => {
            if (e.key === 'Escape') cancel();
          }}
          oninput={() => {
            previewAttemptFailed = false;
            previewError = '';
          }}
          class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
        <button
          type="button"
          onclick={fetchPreview}
          disabled={fetchingPreview || !linkUrl.trim()}
          title="Fetch link preview"
          aria-label="Fetch link preview"
          class="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
        >
          {#if fetchingPreview}
            <LoaderCircle class="h-3.5 w-3.5 animate-spin" />
          {:else}
            <RefreshCw class="h-3.5 w-3.5" />
          {/if}
        </button>
      </div>

      <label
        class="inline-flex cursor-pointer items-center gap-1.5 px-0.5 text-xs text-[var(--text-secondary)]"
        title="Strips known tracking parameters (utm_*, fbclid, gclid, etc.) while keeping functional parameters like ?id=... or ?v=..."
      >
        <input
          type="checkbox"
          bind:checked={removeQueryParams}
          class="h-3.5 w-3.5 rounded border-[var(--border)]"
        />
        Remove tracking parameters
      </label>

      {#if previewImage}
        <div class="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]">
          <img
            src={previewImage}
            alt=""
            class="aspect-video w-full object-cover"
            onerror={() => (previewImage = null)}
          />
        </div>
      {/if}

      {#if previewError}
        <div
          class="space-y-1.5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-2.5 py-2 text-xs text-[var(--danger)]"
        >
          <p>{previewError}</p>
          <button
            type="button"
            onclick={saveLinkWithoutPreview}
            class="cursor-pointer font-semibold underline hover:opacity-80"
          >
            Add link without preview
          </button>
        </div>
      {/if}
    {/if}

    <input
      bind:this={inputEl}
      bind:value={title}
      type="text"
      required={type !== 'link'}
      maxlength="200"
      aria-label="Entry title"
      placeholder={type === 'board'
        ? 'Board title…'
        : type === 'collection'
          ? 'Collection title…'
          : type === 'link'
            ? 'Title (auto-fetched from URL)…'
            : 'Card title…'}
      onkeydown={(e) => {
        if (e.key === 'Escape') cancel();
      }}
      class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
    />

    <textarea
      bind:value={description}
      rows="2"
      maxlength="10000"
      aria-label="Optional description"
      placeholder="Optional description…"
      onkeydown={(e) => {
        if (e.key === 'Escape') cancel();
      }}
      class="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
    ></textarea>

    <div class="flex items-center gap-1.5">
      <button
        type="submit"
        disabled={submitting || (type === 'link' ? !linkUrl.trim() : !title.trim())}
        class="flex-1 cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
      >
        {#if submitting}
          {type === 'link' ? 'Fetching & adding…' : 'Adding…'}
        {:else}
          {type === 'board'
            ? 'Add Board'
            : type === 'collection'
              ? 'Add Collection'
              : type === 'link'
                ? 'Add Link'
                : 'Add Card'}
        {/if}
      </button>
      <button
        type="button"
        onclick={cancel}
        aria-label="Cancel"
        title="Cancel"
        class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
  </form>
{/if}
