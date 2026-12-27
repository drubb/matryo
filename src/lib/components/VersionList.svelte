<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { tick } from 'svelte';
  import { ChevronDown, ChevronRight } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { diffLines } from '#lib/text-diff.js';
  import { formatTime, isoTime } from '#lib/time.js';
  import type { EntrySummary, EntryVersion } from '#lib/types.js';
  import MarkdownPreview from './MarkdownPreview.svelte';

  let {
    entryId,
    current,
    canDelete,
    onUse,
  }: {
    entryId: string;
    /** The entry as it is stored now. */
    current: EntrySummary;
    canDelete: boolean;
    onUse: (version: EntryVersion) => void;
  } = $props();

  const uid = $props.id();
  let isOpen = $state(false);
  let versions = $state.raw<EntryVersion[] | null>(null);
  let selectedId = $state<number | null>(null);
  let view = $state<'changes' | 'text'>('changes');
  let confirming = $state(false);
  let busy = $state(false);
  let error = $state('');
  let announcement = $state('');
  let toggleEl = $state<HTMLButtonElement | null>(null);

  let path = $derived(`/api/entries/${encodeURIComponent(entryId)}/versions`);

  async function toggle() {
    isOpen = !isOpen;
    announcement = '';
    if (!isOpen || versions) return;
    error = '';
    try {
      versions = (await apiRequest<{ versions: EntryVersion[] }>(path)).versions;
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_load_earlier_versions();
    }
  }

  function select(id: number) {
    selectedId = selectedId === id ? null : id;
    view = 'changes';
  }

  async function use(version: EntryVersion) {
    onUse(version);
    isOpen = false;
    selectedId = null;
    await tick();
    toggleEl?.focus();
    announcement = m.the_form_now_has_the_text_from({
      time: formatTime(version.replacedAt),
    });
  }

  async function keepAll() {
    confirming = false;
    await tick();
    document.getElementById(`${uid}-delete`)?.focus();
  }

  async function removeAll() {
    busy = true;
    error = '';
    try {
      await apiRequest(path, { method: 'DELETE' });
      versions = [];
      confirming = false;
      announcement = m.earlier_versions_deleted();
      toggleEl?.focus();
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_delete_earlier_versions();
    } finally {
      busy = false;
    }
  }

  const fieldsOf = (v: { title: string; url: string | null }) =>
    current.type === 'link' ? `${v.title}\n${v.url ?? ''}` : v.title;

  const isSameAsNow = (v: EntryVersion) =>
    fieldsOf(v) === fieldsOf({ title: current.title, url: current.url ?? null }) &&
    v.description === current.description;

  const buttonClass =
    'cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50';
  const viewClass =
    'cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]';
</script>

{#snippet comparison(label: string, before: string, now: string)}
  {#if before !== now}
    <p class="mt-2 text-xs font-medium text-[var(--text-secondary)]">{label}</p>
    <div
      class="mt-1 overflow-hidden rounded-lg border border-[var(--border)] text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-[var(--text-primary)]"
    >
      {#each diffLines(before, now) as line, index (index)}
        {#if line.kind === 'skipped'}
          <p class="bg-[var(--bg-muted)] px-2 py-0.5 text-[var(--text-secondary)]">{line.text}</p>
        {:else if line.kind === 'old'}
          <p class="bg-[var(--danger-soft)] px-2 py-0.5">
            <span aria-hidden="true" class="mr-1.5">−</span><span class="sr-only">
              {m.earlier()}
            </span>{line.text}
          </p>
        {:else if line.kind === 'new'}
          <p class="bg-[var(--accent-soft)] px-2 py-0.5">
            <span aria-hidden="true" class="mr-1.5">+</span><span class="sr-only">
              {m.now()}
            </span>{line.text}
          </p>
        {:else}
          <p class="px-2 py-0.5">{line.text}</p>
        {/if}
      {/each}
    </div>
  {/if}
{/snippet}

<!-- Positioned, so the hidden status text cannot make the dialog around it scroll. -->
<section class="relative">
  <h2 class="text-xs font-medium text-[var(--text-secondary)]">
    <button
      type="button"
      bind:this={toggleEl}
      onclick={toggle}
      aria-expanded={isOpen}
      aria-controls={`${uid}-list`}
      class="inline-flex cursor-pointer items-center gap-1 rounded hover:text-[var(--text-primary)]"
    >
      {#if isOpen}
        <ChevronDown class="h-3.5 w-3.5" />
      {:else}
        <ChevronRight class="h-3.5 w-3.5" />
      {/if}
      {m.earlier_versions()}{versions?.length ? ` (${versions.length})` : ''}
    </button>
  </h2>
  <div id={`${uid}-list`} hidden={!isOpen} class="mt-1.5">
    {#if versions?.length}
      <ol class="space-y-2">
        {#each versions as version (version.id)}
          <li class="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2">
            <button
              type="button"
              onclick={() => select(version.id)}
              aria-expanded={selectedId === version.id}
              class="w-full cursor-pointer text-left text-xs wrap-anywhere text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {#snippet time({ children }: { children?: Snippet })}<time
                  datetime={isoTime(version.replacedAt)}
                >
                  {@render children?.()}
                </time>{/snippet}
              {#snippet strong({ children }: { children?: Snippet })}<span
                  class="font-semibold text-[var(--text-primary)]"
                >
                  {@render children?.()}
                </span>{/snippet}
              {#if version.tokenName}<ParaglideMessage
                  message={m.before_time_changed_by_person_with_token}
                  inputs={{
                    time: formatTime(version.replacedAt),
                    person: version.replacedBy,
                    token: version.tokenName,
                  }}
                  {time}
                  {strong}
                />{:else}<ParaglideMessage
                  message={m.before_time_changed_by_person}
                  inputs={{ time: formatTime(version.replacedAt), person: version.replacedBy }}
                  {time}
                  {strong}
                />{/if}
            </button>
            {#if selectedId === version.id}
              <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div role="group" aria-label={m.show()} class="flex gap-1">
                  <button
                    type="button"
                    aria-pressed={view === 'changes'}
                    onclick={() => (view = 'changes')}
                    class={viewClass}
                  >
                    {m.changes_since_then()}
                  </button>
                  <button
                    type="button"
                    aria-pressed={view === 'text'}
                    onclick={() => (view = 'text')}
                    class={viewClass}
                  >
                    {m.text()}
                  </button>
                </div>
                <button type="button" onclick={() => use(version)} class={buttonClass}>
                  {m.use_this_version()}
                </button>
              </div>
              {#if view === 'text'}
                <p class="mt-2 text-sm font-semibold wrap-anywhere text-[var(--text-primary)]">
                  {version.title}
                </p>
                {#if version.url}
                  <p class="text-xs wrap-anywhere text-[var(--text-secondary)]">{version.url}</p>
                {/if}
                {#if current.type === 'card'}
                  <MarkdownPreview source={version.description} />
                {:else}
                  <p
                    class="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-[var(--text-primary)]"
                  >
                    {version.description}
                  </p>
                {/if}
              {:else if isSameAsNow(version)}
                <p class="mt-2 text-xs text-[var(--text-secondary)]">{m.same_as_now()}</p>
              {:else}
                {@render comparison(
                  current.type === 'link' ? m.title_and_url() : m.title(),
                  fieldsOf(version),
                  fieldsOf({ title: current.title, url: current.url ?? null }),
                )}
                {@render comparison(m.description(), version.description, current.description)}
              {/if}
            {/if}
          </li>
        {/each}
      </ol>
      {#if canDelete}
        <div class="mt-2 flex flex-wrap items-center justify-end gap-2">
          {#if confirming}
            <span class="text-xs text-[var(--text-secondary)]">{m.this_cannot_be_undone()}</span>
            <button type="button" disabled={busy} onclick={keepAll} class={buttonClass}>
              {m.keep()}
            </button>
            <button
              type="button"
              disabled={busy}
              {@attach (el) => el.focus()}
              onclick={removeAll}
              class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
            >
              {m.delete_for_good()}
            </button>
          {:else}
            <button
              id={`${uid}-delete`}
              type="button"
              onclick={() => (confirming = true)}
              class={buttonClass}
            >
              {m.delete_earlier_versions()}
            </button>
          {/if}
        </div>
      {/if}
    {:else if versions}
      <p class="text-sm text-[var(--text-secondary)]">
        {m.nothing_yet_matryo_keeps_the_text_of()}
      </p>
    {/if}
    {#if error}
      <p role="alert" class="mt-1.5 text-xs text-[var(--danger)]">{error}</p>
    {/if}
  </div>
  <p class="mt-1 text-xs text-[var(--text-secondary)] empty:mt-0" role="status">{announcement}</p>
</section>
