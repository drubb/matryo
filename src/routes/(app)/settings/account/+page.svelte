<script lang="ts">
  import { untrack } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import { Eye, EyeOff } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';

  let { data } = $props();

  // Updates of the page must not replace what somebody is typing.
  let usernameInput = $state(untrack(() => data.user.username));
  let displayNameInput = $state(untrack(() => data.user.displayName));
  let newPassword = $state('');
  let confirmPassword = $state('');
  let currentPassword = $state('');
  let revokeTokensOnPasswordChange = $state(true);
  let showCurrentPassword = $state(false);
  let showNewPassword = $state(false);
  let savingAccount = $state(false);
  let accountError = $state('');
  let accountSuccess = $state('');

  let usernameChanged = $derived(usernameInput.trim() !== data.user.username);
  let displayNameChanged = $derived(displayNameInput.trim() !== data.user.displayName);
  let hasAccountChange = $derived(usernameChanged || displayNameChanged || newPassword.length > 0);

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
    const hadTokens = data.hasApiTokens;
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
        payload.newPassword && hadTokens && revokeTokensOnPasswordChange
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
      await invalidateAll();
    } catch (err) {
      accountError = err instanceof Error ? err.message : 'Failed to update account';
    } finally {
      savingAccount = false;
    }
  }
</script>

<form onsubmit={handleAccountSubmit} class="space-y-4">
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
    {#if data.hasApiTokens}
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
