<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { applyCardLayout, CARD_LAYOUT_OPTIONS } from '#lib/card-layout.js';
  import EntryCard from '#lib/components/EntryCard.svelte';
  import ShortcutsModal from '#lib/components/ShortcutsModal.svelte';
  import { applyFontSize, FONT_SIZE_OPTIONS } from '#lib/font-size.js';
  import { LANGUAGE_OPTIONS } from '#lib/language.js';
  import { saveSettings } from '#lib/settings-api.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type {
    CardLayoutPreference,
    EntrySummary,
    FontSizePreference,
    Label,
    LanguagePreference,
  } from '#lib/types.js';

  let { data } = $props();

  let cardLayout = $derived(data.settings.cardLayout);
  let fontSize = $derived(data.settings.fontSize);
  let showShortcuts = $state(false);

  async function chooseCardLayout(next: CardLayoutPreference) {
    cardLayout = next;
    applyCardLayout(next, false);
    try {
      await saveSettings({ cardLayout: next });
    } catch (err) {
      toasts.showError(err, m.failed_to_save_settings());
      cardLayout = data.settings.cardLayout;
      applyCardLayout(cardLayout, false);
    }
  }

  async function chooseFontSize(next: FontSizePreference) {
    fontSize = next;
    applyFontSize(next, false);
    try {
      await saveSettings({ fontSize: next });
    } catch (err) {
      toasts.showError(err, m.failed_to_save_settings());
      fontSize = data.settings.fontSize;
      applyFontSize(fontSize, false);
    }
  }

  async function chooseLanguage(select: HTMLSelectElement) {
    try {
      await saveSettings({ language: select.value as LanguagePreference });
      // The server sends the page in the new language
      location.reload();
    } catch (err) {
      toasts.showError(err, m.failed_to_save_settings());
      select.value = data.settings.language;
    }
  }

  const SAMPLE_LABELS: Label[] = [
    { id: 'sample-1', name: m.garden(), color: 'green', usageCount: 0 },
    { id: 'sample-2', name: m.weekend(), color: 'blue', usageCount: 0 },
  ];
  const SAMPLE: EntrySummary = {
    id: 'sample',
    columnId: null,
    type: 'card',
    title: m.plan_the_vegetable_garden_for_the_next(),
    description: '',
    position: 0,
    dueDate: null,
    archivedAt: null,
    labelIds: SAMPLE_LABELS.map((l) => l.id),
    assignees: [],
    commentCount: 2,
    attachmentCount: 0,
    voteCount: 0,
    myVotes: 0,
    revision: 1,
    createdAt: '',
    updatedAt: '',
    summary: {
      plainSnippet: m.tomatoes_need_the_sunny_spot_next_to(),
      hasMermaid: false,
      hasCode: false,
      imageCount: 0,
      firstImageUrl: null,
      tasksTotal: 5,
      tasksDone: 2,
    },
  };
  const nothing = () => {};
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div class="min-w-0 flex-1 basis-60">
      <label for="language" class="text-sm font-semibold text-[var(--text-primary)]">
        {m.language()}
      </label>
      <p id="language-hint" class="mt-0.5 text-xs text-[var(--text-secondary)]">
        {m.the_language_of_the_app_and_its()}
      </p>
    </div>
    <select
      id="language"
      aria-describedby="language-hint"
      value={data.settings.language}
      onchange={(e) => chooseLanguage(e.currentTarget)}
      class="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-1.5 pl-2.5 text-sm text-[var(--text-primary)] focus:border-[var(--accent)]"
    >
      {#each LANGUAGE_OPTIONS as option (option.value)}
        <option value={option.value}>{option.label}</option>
      {/each}
    </select>
  </div>
  <hr class="border-[var(--border)]" />
  <fieldset class="min-w-0">
    <legend class="text-sm font-semibold text-[var(--text-primary)]">{m.card_layout()}</legend>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.how_much_the_cards_on_a_board()}
    </p>
    <div class="mt-3 grid grid-cols-3 gap-2">
      {#each CARD_LAYOUT_OPTIONS as option (option.value)}
        <label
          class="flex cursor-pointer flex-col items-center rounded-lg border px-2.5 py-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)] {cardLayout ===
          option.value
            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'}"
        >
          <input
            type="radio"
            name="card-layout"
            value={option.value}
            checked={cardLayout === option.value}
            onchange={() => chooseCardLayout(option.value)}
            class="sr-only"
          />
          <span class="text-sm font-medium">{option.label}</span>
          <span class="text-xs">{option.description}</span>
        </label>
      {/each}
    </div>
  </fieldset>
  <div aria-hidden="true" inert class="max-w-72">
    <EntryCard
      entry={SAMPLE}
      labels={SAMPLE_LABELS}
      onDragStart={nothing}
      onDragEnd={nothing}
      onDragOver={nothing}
      onDrop={nothing}
      onEdit={nothing}
      onDelete={nothing}
      onOpenBoard={nothing}
    />
  </div>
  <hr class="border-[var(--border)]" />
  <fieldset class="min-w-0">
    <legend class="text-sm font-semibold text-[var(--text-primary)]">{m.font_size()}</legend>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.the_size_of_all_text_in_the()}
    </p>
    <div class="mt-3 grid grid-cols-3 gap-2">
      {#each FONT_SIZE_OPTIONS as option (option.value)}
        <label
          class="flex cursor-pointer flex-col items-center rounded-lg border px-2.5 py-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)] {fontSize ===
          option.value
            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'}"
        >
          <input
            type="radio"
            name="font-size"
            value={option.value}
            checked={fontSize === option.value}
            onchange={() => chooseFontSize(option.value)}
            class="sr-only"
          />
          <span class="text-sm font-medium">{option.label}</span>
          <span class="text-xs">{option.percent}</span>
        </label>
      {/each}
    </div>
  </fieldset>
  <section class="flex items-center justify-between gap-4 border-t border-[var(--border)] pt-5">
    <div class="min-w-0">
      <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.keyboard()}</h2>
      <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
        {m.see_all_shortcuts_or_turn_off_the()}
      </p>
    </div>
    <button
      type="button"
      onclick={() => (showShortcuts = true)}
      class="shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
    >
      {m.shortcuts()}
    </button>
  </section>
</div>

<ShortcutsModal
  open={showShortcuts}
  singleKeys={data.settings.singleKeyShortcuts}
  onChange={(singleKeyShortcuts) =>
    saveSettings({ singleKeyShortcuts }).catch((err) =>
      toasts.showError(err, m.failed_to_save_settings()),
    )}
  onClose={() => (showShortcuts = false)}
/>
