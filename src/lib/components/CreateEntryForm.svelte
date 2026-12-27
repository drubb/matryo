<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import {
    Columns3,
    FileText,
    LayoutGrid,
    Link2,
    LoaderCircle,
    Plus,
    RefreshCw,
    X,
  } from '@lucide/svelte';
  import { untrack } from 'svelte';
  import type { SharedContent } from '#lib/shared-content.js';
  import type {
    BoardTemplate,
    CreateEntryPayload,
    DuplicateLinkMatch,
    EntryType,
    LinkPreview,
  } from '#lib/types.js';
  import { apiRequest } from '#lib/api.js';
  import { boardHref } from '#lib/hrefs.js';
  import { onImageError } from '#lib/image-error.js';
  import { deriveEmbedUrl, stripQueryParams } from '#lib/url.js';
  import TemplateOptions from './TemplateOptions.svelte';

  let {
    templates = [],
    shared = null,
    onCreate,
    onCancel,
  }: {
    templates?: BoardTemplate[];
    /** Content from another app. The form is open from the start then. */
    shared?: SharedContent | null;
    onCreate: (payload: CreateEntryPayload) => Promise<void>;
    onCancel?: () => void;
  } = $props();

  // Only the first value counts, since people can change it from here on.
  const initial = untrack(() => shared);
  let open = $state(initial !== null);
  let type = $state<EntryType>(initial?.type ?? 'card');
  let title = $state(initial?.title ?? '');
  let description = $state(initial?.description ?? '');
  let linkUrl = $state(initial?.url ?? '');
  let removeQueryParams = $state(true);
  /** Data fetched for `linkUrl`. Dropped as soon as the URL changes. */
  let preview = $state.raw<LinkPreview | null>(null);
  let imageBroken = $state(false);
  let duplicates = $state.raw<DuplicateLinkMatch[]>([]);
  let fetchingPreview = $state(false);
  let previewError = $state('');
  let previewAttemptFailed = $state(false);
  let selectedTemplateId = $state<string>('');
  let submitting = $state(false);
  let inputEl = $state<HTMLInputElement | null>(null);
  let urlInputEl = $state<HTMLInputElement | null>(null);

  let selectedTemplate = $derived(templates.find((t) => t.id === selectedTemplateId) ?? null);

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
    preview = null;
    previewError = '';
    previewAttemptFailed = false;
  }

  function close() {
    open = false;
    resetFields();
  }

  function cancel() {
    close();
    onCancel?.();
  }

  /** Forgets everything that was fetched for another URL, but keeps text the user typed. */
  function handleUrlInput() {
    previewAttemptFailed = false;
    previewError = '';
    if (!preview) return;
    if (title === preview.title) title = '';
    if (description === preview.description) description = '';
    preview = null;
  }

  async function loadPreview(): Promise<boolean> {
    const requestedUrl = linkUrl.trim();
    previewError = '';
    previewAttemptFailed = false;
    try {
      const result = await apiRequest<LinkPreview>('/api/links/preview', {
        method: 'POST',
        body: JSON.stringify({ url: requestedUrl }),
      });
      if (requestedUrl !== linkUrl.trim()) return false; // Edited while the request was running
      if (!title.trim() || title === preview?.title) title = result.title;
      if (!description.trim() || description === preview?.description) {
        description = result.description;
      }
      preview = result;
      imageBroken = false;
      return true;
    } catch (err) {
      if (requestedUrl === linkUrl.trim()) {
        previewError = err instanceof Error ? err.message : m.failed_to_fetch_link_preview();
        previewAttemptFailed = true;
      }
      return false;
    }
  }

  async function fetchPreview() {
    if (!linkUrl.trim() || fetchingPreview) return;
    fetchingPreview = true;
    await loadPreview();
    fetchingPreview = false;
  }

  $effect(() => {
    const url = type === 'link' ? linkUrl.trim() : '';
    duplicates = [];
    if (!/^https?:\/\/[^/]+\.[^/]+/i.test(url)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiRequest<{ matches: DuplicateLinkMatch[] }>(
        `/api/entries/find-link?url=${encodeURIComponent(url)}`,
        { signal: controller.signal },
      ).then(
        (res) => (duplicates = res.matches),
        () => {}, // The hint is optional, so a failed lookup is not worth an error.
      );
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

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

  async function createLink() {
    const url = resolvedLinkUrl(linkUrl);
    const host = deriveSiteFromUrl(url);
    await onCreate({
      type: 'link',
      title: title.trim() || host || url,
      description,
      url,
      previewImage: preview?.previewImage ?? null,
      siteName: preview?.siteName || host,
      embedUrl: preview ? preview.embedUrl : deriveEmbedUrl(url),
    });
    close();
  }

  async function saveLinkWithoutPreview() {
    if (!linkUrl.trim() || submitting) return;
    submitting = true;
    try {
      await createLink();
    } catch {
      // onCreate has already reported the problem; the form stays open for another try.
    } finally {
      submitting = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (submitting) return;

    if (type === 'link') {
      if (!linkUrl.trim()) return;
      submitting = true;
      try {
        // Fetch the preview first if the user has neither done so nor entered a title. Shared
        // links often come with a title, but nobody had the chance to fetch anything for them.
        const needsPreview = !title.trim() || (initial !== null && !preview);
        if (needsPreview && !previewAttemptFailed && !(await loadPreview()) && !title.trim())
          return;
        await createLink();
      } catch {
        // onCreate has already reported the problem; the form stays open for another try.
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
      close();
    } catch {
      // onCreate has already reported the problem; the form stays open for another try.
    } finally {
      submitting = false;
    }
  }
</script>

{#if !open}
  <button
    type="button"
    onclick={startOpen}
    title={m.add_entry()}
    data-new-entry
    class="flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card)]/70 hover:text-[var(--text-primary)]"
  >
    <Plus class="h-4 w-4" />
    {m.add_entry()}
  </button>
{:else}
  <form
    onsubmit={submit}
    class="space-y-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-2.5 shadow-sm"
  >
    <div
      class="grid grid-cols-2 gap-1 rounded-lg bg-[var(--bg-muted)] p-0.5"
      role="group"
      aria-label={m.entry_type()}
    >
      <button
        type="button"
        onclick={() => (type = 'card')}
        aria-pressed={type === 'card'}
        title={m.card()}
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'card'
          ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <FileText class="h-3 w-3" />
        {m.card()}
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
        title={m.board()}
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'board'
          ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <Columns3 class="h-3 w-3" />
        {m.board()}
      </button>
      <button
        type="button"
        onclick={() => (type = 'collection')}
        aria-pressed={type === 'collection'}
        title={m.collection()}
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'collection'
          ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <LayoutGrid class="h-3 w-3" />
        {m.collection()}
      </button>
      <button
        type="button"
        onclick={() => (type = 'link')}
        aria-pressed={type === 'link'}
        title={m.link()}
        class="inline-flex cursor-pointer items-center justify-center gap-1 rounded-md py-1 text-xs font-medium transition-colors {type ===
        'link'
          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}"
      >
        <Link2 class="h-3 w-3" />
        {m.link()}
      </button>
    </div>

    {#if type === 'board'}
      <div>
        <select
          bind:value={selectedTemplateId}
          aria-label={m.board_template()}
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)]"
        >
          <option value="">{m.empty_board_no_columns()}</option>
          <TemplateOptions {templates} />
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
          aria-label={m.link_url()}
          placeholder="https://…"
          onkeydown={(e) => {
            if (e.key === 'Escape') cancel();
          }}
          oninput={handleUrlInput}
          class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
        <button
          type="button"
          onclick={fetchPreview}
          disabled={fetchingPreview || !linkUrl.trim()}
          title={m.fetch_link_preview()}
          aria-label={m.fetch_link_preview()}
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
        title={m.strips_known_tracking_parameters_utm_fbclid_gclid()}
      >
        <input
          type="checkbox"
          bind:checked={removeQueryParams}
          class="h-3.5 w-3.5 rounded border-[var(--border)]"
        />
        {m.remove_tracking_parameters()}
      </label>

      {#if duplicates.length > 0}
        <div
          role="status"
          class="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-muted)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
        >
          <p class="font-medium">{m.you_already_saved_this_link()}</p>
          <ul class="mt-1 space-y-0.5">
            {#each duplicates.slice(0, 3) as match (match.id)}
              <li class="truncate">
                <a
                  href={`${boardHref(match.boardId)}#entry-${match.id}`}
                  title={match.title}
                  class="text-[var(--accent)] underline"
                >
                  {match.location}
                </a>
              </li>
            {/each}
          </ul>
          {#if duplicates.length > 3}
            <p class="mt-0.5">{m.and_count_more({ count: duplicates.length - 3 })}</p>
          {/if}
        </div>
      {/if}

      {#if preview?.previewImage && !imageBroken}
        <div class="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-muted)]">
          <img
            src={preview.previewImage}
            alt=""
            class="aspect-video w-full object-cover"
            {@attach onImageError(() => (imageBroken = true))}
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
            {m.add_link_without_preview()}
          </button>
        </div>
      {/if}
    {/if}

    <input
      bind:this={inputEl}
      data-new-entry
      bind:value={title}
      type="text"
      required={type !== 'link'}
      maxlength="200"
      aria-label={m.entry_title()}
      placeholder={type === 'board'
        ? m.board_title_placeholder()
        : type === 'collection'
          ? m.collection_title()
          : type === 'link'
            ? m.title_auto_fetched_from_url()
            : m.card_title()}
      onkeydown={(e) => {
        if (e.key === 'Escape') cancel();
      }}
      class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
    />

    <textarea
      bind:value={description}
      rows="2"
      maxlength="10000"
      aria-label={m.optional_description()}
      placeholder={m.optional_description_placeholder()}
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
          {type === 'link' ? m.fetching_adding() : m.adding()}
        {:else}
          {type === 'board'
            ? m.add_board()
            : type === 'collection'
              ? m.add_collection()
              : type === 'link'
                ? m.add_link()
                : m.add_card()}
        {/if}
      </button>
      <button
        type="button"
        onclick={cancel}
        aria-label={m.cancel()}
        title={m.cancel()}
        class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>
  </form>
{/if}
