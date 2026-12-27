<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Plus, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { LABEL_COLORS } from '#lib/label-colors.js';
  import type { Label } from '#lib/types.js';
  import LabelChip from './LabelChip.svelte';

  let {
    labels,
    selected = $bindable(),
    ownerName = null,
    onLabelsChanged,
  }: {
    labels: Label[];
    selected: string[];
    /** Set on shared boards, where only the owner can create labels. */
    ownerName?: string | null;
    onLabelsChanged: () => Promise<void>;
  } = $props();

  /** The most space that the suggestions need, including their distance from the field. */
  const LIST_HEIGHT_REM = 12;

  const uid = $props.id();
  let inputEl = $state<HTMLInputElement | null>(null);
  let query = $state('');
  let listOpen = $state(false);
  let opensUpwards = $state(true);
  let activeIndex = $state(0);
  let busy = $state(false);
  let error = $state('');

  let name = $derived(query.trim());
  let assigned = $derived(labels.filter((l) => selected.includes(l.id)));
  let matches = $derived(
    labels.filter(
      (l) => !selected.includes(l.id) && l.name.toLowerCase().includes(name.toLowerCase()),
    ),
  );
  let sameName = $derived(labels.find((l) => l.name.toLowerCase() === name.toLowerCase()));
  let canCreate = $derived(name !== '' && !sameName && !ownerName);
  let optionCount = $derived(matches.length + (canCreate ? 1 : 0));
  /** New labels get a color that is not taken yet. It can be changed under "Labels". */
  let nextColor = $derived(
    LABEL_COLORS.find((color) => !labels.some((l) => l.color === color)) ??
      LABEL_COLORS[labels.length % LABEL_COLORS.length],
  );

  function openList() {
    if (inputEl) {
      const area = inputEl.closest('.kanban-scroll')?.getBoundingClientRect().top ?? 0;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      opensUpwards = inputEl.getBoundingClientRect().top - area > LIST_HEIGHT_REM * rem;
    }
    listOpen = true;
    activeIndex = 0;
  }

  function assign(label: Label) {
    selected = [...selected, label.id];
    query = '';
    activeIndex = 0;
  }

  function remove(label: Label) {
    selected = selected.filter((id) => id !== label.id);
    // The clicked button is gone, so keep the focus here without opening the suggestions.
    inputEl?.focus();
    listOpen = false;
  }

  async function create() {
    if (busy) return;
    busy = true;
    error = '';
    try {
      const label = await apiRequest<Label>('/api/labels', {
        method: 'POST',
        body: JSON.stringify({ name, color: nextColor }),
      });
      await onLabelsChanged();
      assign(label);
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_create_label();
    } finally {
      busy = false;
    }
  }

  function choose(index: number) {
    if (index < matches.length) assign(matches[index]);
    else if (canCreate) void create();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault(); // Would save the whole entry
      if (listOpen) choose(activeIndex);
      else openList();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!listOpen) openList();
      else if (optionCount > 0) {
        activeIndex = (activeIndex + (e.key === 'ArrowDown' ? 1 : -1) + optionCount) % optionCount;
      }
    } else if (e.key === 'Escape' && listOpen) {
      // Closes the suggestions only, not the dialog around them
      e.preventDefault();
      e.stopPropagation();
      listOpen = false;
    }
  }

  function keepInView(isActive: boolean) {
    return (el: HTMLElement) => {
      if (isActive) el.scrollIntoView({ block: 'nearest' });
    };
  }
</script>

{#snippet option(index: number, content: import('svelte').Snippet)}
  <!-- Keyboard use goes through the text field, which keeps the focus. -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <li
    id={`${uid}-option-${index}`}
    role="option"
    aria-selected={index === activeIndex}
    onpointerdown={(e) => e.preventDefault()}
    onpointerenter={() => (activeIndex = index)}
    onclick={() => choose(index)}
    {@attach keepInView(index === activeIndex)}
    class="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-[var(--text-primary)] {index ===
    activeIndex
      ? 'bg-[var(--accent-soft)]'
      : ''}"
  >
    {@render content()}
  </li>
{/snippet}

<div>
  <label for={`${uid}-input`} class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
    {m.labels()}
  </label>
  <div class="relative">
    <input
      bind:this={inputEl}
      id={`${uid}-input`}
      type="text"
      role="combobox"
      aria-expanded={listOpen}
      aria-controls={`${uid}-list`}
      aria-autocomplete="list"
      aria-activedescendant={listOpen && optionCount > 0
        ? `${uid}-option-${activeIndex}`
        : undefined}
      autocomplete="off"
      bind:value={query}
      maxlength="40"
      placeholder={m.add_a_label()}
      onfocus={openList}
      onclick={() => !listOpen && openList()}
      oninput={() => {
        error = '';
        openList();
      }}
      onblur={() => (listOpen = false)}
      onkeydown={handleKeyDown}
      class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
    />
    <!-- Opens upwards if it can, so it does not cover the assigned labels. -->
    <div
      class={[
        'absolute inset-x-0 z-20 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-lg',
        opensUpwards ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
        !listOpen && 'hidden',
      ]}
    >
      <ul
        id={`${uid}-list`}
        role="listbox"
        aria-label={m.label_suggestions()}
        class="kanban-scroll max-h-44 overflow-y-auto {optionCount === 0 ? 'hidden' : ''}"
      >
        {#each matches as label, index (label.id)}
          {#snippet chip()}<LabelChip {label} />{/snippet}
          {@render option(index, chip)}
        {/each}
        {#if canCreate}
          {#snippet creation()}
            <Plus class="h-3 w-3 shrink-0" />
            {m.create()}
            <LabelChip label={{ name, color: nextColor }} />
          {/snippet}
          {@render option(matches.length, creation)}
        {/if}
      </ul>
      {#if optionCount === 0}
        <p class="px-2 py-1.5 text-xs text-[var(--text-muted)]">
          {#if sameName}
            {m.name_is_already_assigned({ name: sameName.name })}
          {:else if ownerName}
            {m.you_can_use_labels_that_are_already({ owner_name: ownerName })}
          {:else if labels.length > 0}
            {m.all_labels_are_assigned_type_a_name()}
          {:else}
            {m.type_a_name_to_create_your_first()}
          {/if}
        </p>
      {/if}
    </div>
  </div>
  {#if assigned.length > 0}
    <ul class="mt-2 flex flex-wrap gap-1.5" aria-label={m.assigned_labels()}>
      {#each assigned as label (label.id)}
        <li class="flex max-w-full">
          <LabelChip {label}>
            <button
              type="button"
              onclick={() => remove(label)}
              aria-label={m.remove_label_name({ name: label.name })}
              title={m.remove_label()}
              class="-mr-0.5 inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-70 hover:bg-[var(--text-primary)]/15 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-offset-0!"
            >
              <X class="h-3 w-3" />
            </button>
          </LabelChip>
        </li>
      {/each}
    </ul>
  {/if}
  {#if error}
    <p role="alert" class="mt-1.5 text-xs text-[var(--danger)]">{error}</p>
  {/if}
</div>
