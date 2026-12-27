<script lang="ts">
  import { Download, Eye, EyeOff, Settings, Upload, X } from '@lucide/svelte';
  import type {
    ApiToken,
    AppSettings,
    CardLayoutPreference,
    FontSizePreference,
  } from '#lib/types.js';
  import { apiRequest } from '#lib/api.js';
  import { attachLightDismissFallback } from '#lib/dialog.js';
  import { formatFileSize } from '#lib/file-size.js';
  import { applyFontSize, FONT_SIZE_OPTIONS } from '#lib/font-size.js';
  import { applyCardLayout, CARD_LAYOUT_OPTIONS } from '#lib/card-layout.js';
  import ApiTokenSettings from './ApiTokenSettings.svelte';
  import ContentImport from './ContentImport.svelte';
  import InboxSettings from './InboxSettings.svelte';
  import PushSettings from './PushSettings.svelte';

  let {
    open = false,
    settings,
    userId,
    username: currentUsername,
    displayName: currentDisplayName,
    sharedBoardCount,
    sharedTemplateCount,
    hasOtherUsers,
    version,
    onSave,
    onAccountUpdated,
    onImported,
    onShowShortcuts,
    onClose,
  }: {
    open: boolean;
    settings: AppSettings;
    userId: number;
    username: string;
    displayName: string;
    sharedBoardCount: number;
    sharedTemplateCount: number;
    hasOtherUsers: boolean;
    version: string;
    onSave: (payload: Partial<AppSettings>) => Promise<void>;
    onAccountUpdated?: (username: string) => Promise<void> | void;
    onImported?: () => Promise<void> | void;
    onShowShortcuts: () => void;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let fontSize = $state<FontSizePreference>('large');
  let cardLayout = $state<CardLayoutPreference>('standard');
  let saving = $state(false);
  let error = $state('');
  let saved = false;

  // Account credentials form
  let usernameInput = $state('');
  let displayNameInput = $state('');
  let newPassword = $state('');
  let confirmPassword = $state('');
  let currentPassword = $state('');
  let revokeTokensOnPasswordChange = $state(true);
  let showCurrentPassword = $state(false);
  let showNewPassword = $state(false);
  let savingAccount = $state(false);
  let accountError = $state('');
  let accountSuccess = $state('');

  let apiTokens = $state.raw<ApiToken[]>([]);

  // Data export / import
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

  const headingId = `settings-modal-title-${Math.random().toString(36).slice(2, 9)}`;

  let usernameChanged = $derived(usernameInput.trim() !== currentUsername);
  let displayNameChanged = $derived(displayNameInput.trim() !== currentDisplayName);
  let hasAccountChange = $derived(usernameChanged || displayNameChanged || newPassword.length > 0);

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    return attachLightDismissFallback(el, () => {
      if (el.open) el.close();
    });
  });

  let wasOpen = false;

  $effect(() => {
    const el = dialogEl;
    if (!el) return;
    if (open) {
      if (!wasOpen) {
        wasOpen = true;
        fontSize = settings.fontSize;
        cardLayout = settings.cardLayout;
        saved = false;
        error = '';
        saving = false;
        usernameInput = currentUsername;
        displayNameInput = currentDisplayName;
        newPassword = '';
        confirmPassword = '';
        currentPassword = '';
        revokeTokensOnPasswordChange = true;
        showCurrentPassword = false;
        showNewPassword = false;
        savingAccount = false;
        accountError = '';
        accountSuccess = '';
        pendingImport = null;
        importing = false;
        dataError = '';
        dataSuccess = '';
      }
      if (!el.open) el.showModal();
    } else {
      wasOpen = false;
      if (el.open) el.close();
    }
  });

  function handleDialogClose() {
    if (dialogEl) dialogEl.returnValue = '';
    if (!saved) {
      applyFontSize(settings.fontSize, false);
      applyCardLayout(settings.cardLayout, false);
    }
    onClose();
  }

  function handleFontSizeChange(next: FontSizePreference) {
    fontSize = next;
    applyFontSize(next, false);
  }

  function handleCardLayoutChange(next: CardLayoutPreference) {
    cardLayout = next;
    applyCardLayout(next, false);
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    saving = true;
    error = '';
    try {
      await onSave({ fontSize, cardLayout });
      saved = true;
      applyFontSize(fontSize, true);
      applyCardLayout(cardLayout, true);
      dialogEl?.close();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save settings';
    } finally {
      saving = false;
    }
  }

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
      await onImported?.();
    } catch (err) {
      dataError = err instanceof Error ? err.message : 'Import failed';
    } finally {
      importing = false;
    }
  }

  async function handleAccountSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (savingAccount || !hasAccountChange) return;

    accountError = '';
    accountSuccess = '';

    const cleanUsername = usernameInput.trim();
    if (usernameChanged && cleanUsername.length < 2) {
      accountError = 'Username must be at least 2 characters.';
      return;
    }
    if (newPassword.length > 0) {
      if (newPassword.length < 8) {
        accountError = 'New password must be at least 8 characters.';
        return;
      }
      if (newPassword !== confirmPassword) {
        accountError = 'New passwords do not match.';
        return;
      }
    }
    if (!currentPassword) {
      accountError = 'Enter your current password to save account changes.';
      return;
    }

    savingAccount = true;
    try {
      const payload: {
        currentPassword: string;
        username?: string;
        displayName?: string;
        newPassword?: string;
        revokeApiTokens?: boolean;
      } = {
        currentPassword,
      };
      if (usernameChanged) payload.username = cleanUsername;
      if (displayNameChanged) payload.displayName = displayNameInput.trim();
      if (newPassword.length > 0) {
        payload.newPassword = newPassword;
        payload.revokeApiTokens = revokeTokensOnPasswordChange;
      }

      const res = await apiRequest<{ username: string; displayName: string }>('/api/auth/account', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });

      usernameInput = res.username;
      displayNameInput = res.displayName;
      newPassword = '';
      confirmPassword = '';
      currentPassword = '';
      const revokedTokenNote =
        payload.newPassword && apiTokens.length > 0 && revokeTokensOnPasswordChange
          ? ' Other sessions have been signed out, and all API tokens are revoked.'
          : payload.newPassword
            ? ' Other sessions have been signed out.'
            : '';
      accountSuccess =
        payload.newPassword && (payload.username || payload.displayName !== undefined)
          ? `Name and password updated.${revokedTokenNote}`
          : payload.newPassword
            ? `Password updated.${revokedTokenNote}`
            : 'Name updated.';
      if (payload.newPassword && revokeTokensOnPasswordChange) apiTokens = [];
      await onAccountUpdated?.(res.username);
    } catch (err) {
      accountError = err instanceof Error ? err.message : 'Failed to update account';
    } finally {
      savingAccount = false;
    }
  }
</script>

<dialog
  bind:this={dialogEl}
  aria-labelledby={headingId}
  onclose={handleDialogClose}
  {...{ closedby: 'any' } as Record<string, string>}
>
  <div class="flex max-h-[calc(var(--safe-height)*0.9)] flex-col">
    <div
      class="flex shrink-0 items-center justify-between border-b border-[var(--border)] px-6 py-4"
    >
      <div class="flex items-center gap-2">
        <span
          title="Settings"
          class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]"
        >
          <Settings class="h-4 w-4" />
        </span>
        <h1 id={headingId} class="text-base font-semibold text-[var(--text-primary)]">Settings</h1>
      </div>
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        aria-label="Close dialog"
        title="Close dialog"
        class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div class="kanban-scroll flex-1 overflow-y-auto px-6 py-5 space-y-6">
      <!-- Appearance Settings Form -->
      <form onsubmit={handleSubmit} class="space-y-5">
        <fieldset>
          <legend class="text-sm font-semibold text-[var(--text-primary)]">Layout style</legend>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            Control how many heading and description lines are shown on board cards. Changes preview
            immediately.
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
                  onchange={() => handleCardLayoutChange(option.value)}
                  class="sr-only"
                />
                <span class="text-sm font-medium">{option.label}</span>
                <span
                  class="text-xs {cardLayout === option.value
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--text-secondary)]'}"
                >
                  {option.description}
                </span>
              </label>
            {/each}
          </div>
        </fieldset>

        <fieldset class="border-t border-[var(--border)] pt-5">
          <legend class="text-sm font-semibold text-[var(--text-primary)]">Font size</legend>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            Adjust the base text size across the app. Changes preview immediately.
          </p>
          <div class="mt-3 grid grid-cols-3 gap-2">
            {#each FONT_SIZE_OPTIONS as option (option.value)}
              <label
                class="flex cursor-pointer flex-col items-center rounded-lg border px-3 py-2 text-center transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--accent)] {fontSize ===
                option.value
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'}"
              >
                <input
                  type="radio"
                  name="font-size"
                  value={option.value}
                  checked={fontSize === option.value}
                  onchange={() => handleFontSizeChange(option.value)}
                  class="sr-only"
                />
                <span class="text-sm font-medium">{option.label}</span>
                <span
                  class="text-xs {fontSize === option.value
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--text-secondary)]'}"
                >
                  {option.percent}
                </span>
              </label>
            {/each}
          </div>
        </fieldset>

        {#if error}
          <p
            role="alert"
            class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {error}
          </p>
        {/if}

        <div class="flex items-center justify-end gap-2">
          <button
            type="submit"
            disabled={saving}
            class="cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save Appearance'}
          </button>
        </div>
      </form>

      <section class="flex items-center justify-between gap-4 border-t border-[var(--border)] pt-5">
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-[var(--text-primary)]">Keyboard</h2>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            See all shortcuts, or turn off the ones that are a single key.
          </p>
        </div>
        <button
          type="button"
          onclick={onShowShortcuts}
          class="shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          Shortcuts
        </button>
      </section>

      <InboxSettings {settings} {onSave} />
      {#if open}<PushSettings {userId} />{/if}

      <!-- Account Credentials Form -->
      <form onsubmit={handleAccountSubmit} class="space-y-4 border-t border-[var(--border)] pt-5">
        <div>
          <h2 class="text-sm font-semibold text-[var(--text-primary)]">Account</h2>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            Update your names or password. Your current password is required to confirm changes.
          </p>
        </div>

        <div>
          <label
            for="settings-username"
            class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Username
          </label>
          <input
            id="settings-username"
            type="text"
            bind:value={usernameInput}
            autocomplete="username"
            spellcheck="false"
            autocapitalize="off"
            autocorrect="off"
            minlength="2"
            maxlength="64"
            required
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label
            for="settings-display-name"
            class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Display name (optional)
          </label>
          <input
            id="settings-display-name"
            type="text"
            bind:value={displayNameInput}
            autocomplete="name"
            maxlength="80"
            placeholder="Shown instead of your username"
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label
            for="settings-new-password"
            class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            New password (optional)
          </label>
          <div class="relative">
            <input
              id="settings-new-password"
              type={showNewPassword ? 'text' : 'password'}
              bind:value={newPassword}
              autocomplete="new-password"
              minlength="8"
              maxlength="256"
              placeholder="Leave blank to keep current password"
              class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-2 pr-10 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onclick={() => (showNewPassword = !showNewPassword)}
              aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
              title={showNewPassword ? 'Hide new password' : 'Show new password'}
              class="absolute inset-y-0 right-0 inline-flex w-10 cursor-pointer items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {#if showNewPassword}
                <EyeOff class="h-4 w-4" />
              {:else}
                <Eye class="h-4 w-4" />
              {/if}
            </button>
          </div>
        </div>

        {#if newPassword.length > 0}
          <div>
            <label
              for="settings-confirm-password"
              class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Confirm new password
            </label>
            <input
              id="settings-confirm-password"
              type={showNewPassword ? 'text' : 'password'}
              bind:value={confirmPassword}
              autocomplete="new-password"
              minlength="8"
              maxlength="256"
              required
              placeholder="Re-enter new password"
              class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
            />
          </div>
          {#if apiTokens.length > 0}
            <label
              class="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]"
            >
              <input
                type="checkbox"
                bind:checked={revokeTokensOnPasswordChange}
                class="h-3.5 w-3.5 rounded border-[var(--border)]"
              />
              Also revoke all API tokens
            </label>
          {/if}
        {/if}

        <div>
          <label
            for="settings-current-password"
            class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Current password
          </label>
          <div class="relative">
            <input
              id="settings-current-password"
              type={showCurrentPassword ? 'text' : 'password'}
              bind:value={currentPassword}
              autocomplete="current-password"
              maxlength="256"
              placeholder="Required to update your account"
              class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-2 pr-10 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onclick={() => (showCurrentPassword = !showCurrentPassword)}
              aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
              title={showCurrentPassword ? 'Hide current password' : 'Show current password'}
              class="absolute inset-y-0 right-0 inline-flex w-10 cursor-pointer items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {#if showCurrentPassword}
                <EyeOff class="h-4 w-4" />
              {:else}
                <Eye class="h-4 w-4" />
              {/if}
            </button>
          </div>
        </div>

        {#if accountError}
          <p
            role="alert"
            class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {accountError}
          </p>
        {/if}

        {#if accountSuccess}
          <p
            role="status"
            class="rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent)]"
          >
            {accountSuccess}
          </p>
        {/if}

        <div class="flex items-center justify-end">
          <button
            type="submit"
            disabled={savingAccount || !hasAccountChange || !currentPassword}
            class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {savingAccount ? 'Updating…' : 'Update Account'}
          </button>
        </div>
      </form>

      <!-- Starts over each time, so a created token is gone after closing -->
      {#if open}
        <ApiTokenSettings bind:tokens={apiTokens} {hasOtherUsers} />
      {/if}

      <!-- Data Export & Import -->
      <section class="space-y-3 border-t border-[var(--border)] pt-5">
        <div>
          <h2 class="text-sm font-semibold text-[var(--text-primary)]">Data &amp; Backup</h2>
          <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
            Export your boards as one ZIP file, including images and attached files. Before an
            import replaces your workspace, the server saves a copy of the database under <code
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
                {sharedTemplateCount === 1 ? 'template' : 'templates'} to everyone. Imported templates
                are private until you make them available again.
              </p>
            {/if}
            {#if sharedBoardCount > 0}
              <p class="text-xs leading-relaxed font-semibold text-[var(--text-primary)]">
                You share {sharedBoardCount}
                {sharedBoardCount === 1 ? 'board' : 'boards'} with other people. They lose access, and
                you would have to share the imported boards again.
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

        {#if open}
          <ContentImport onImported={() => onImported?.()} onOpenBoard={() => dialogEl?.close()} />
        {/if}
      </section>
    </div>

    <div
      class="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--bg-muted)]/40 px-6 py-3.5"
    >
      <p class="text-xs text-[var(--text-secondary)]">Matryo {version}</p>
      <button
        type="button"
        onclick={() => dialogEl?.close()}
        class="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-4 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-muted)]"
      >
        Done
      </button>
    </div>
  </div>
</dialog>
