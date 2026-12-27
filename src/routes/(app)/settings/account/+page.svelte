<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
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
      accountError = m.username_is_too_short_sentence();
      return;
    }
    if (newPassword.length > 0) {
      if (newPassword.length < 8) {
        accountError = m.new_password_is_too_short_sentence();
        return;
      }
      if (newPassword !== confirmPassword) {
        accountError = m.new_passwords_do_not_match();
        return;
      }
    }
    if (!currentPassword) {
      accountError = m.enter_your_current_password_to_save_account();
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
          ? m.other_sessions_have_been_signed_out_and()
          : payload.newPassword
            ? m.other_sessions_have_been_signed_out()
            : '';
      accountSuccess =
        payload.newPassword && (payload.username || payload.displayName !== undefined)
          ? m.name_and_password_updated({ note: revokedTokenNote })
          : payload.newPassword
            ? m.password_updated({ note: revokedTokenNote })
            : m.name_updated();
      await invalidateAll();
    } catch (err) {
      accountError = err instanceof Error ? err.message : m.failed_to_update_account();
    } finally {
      savingAccount = false;
    }
  }
</script>

<form onsubmit={handleAccountSubmit} class="space-y-4">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.account()}</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.update_your_names_or_password_your_current()}
    </p>
  </div>

  <div>
    <label
      for="settings-username"
      class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
    >
      {m.username()}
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
      {m.display_name_optional()}
    </label>
    <input
      id="settings-display-name"
      type="text"
      bind:value={displayNameInput}
      autocomplete="name"
      maxlength="80"
      placeholder={m.shown_instead_of_your_username()}
      class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
    />
  </div>

  <div>
    <label
      for="settings-new-password"
      class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
    >
      {m.new_password_optional()}
    </label>
    <div class="relative">
      <input
        id="settings-new-password"
        type={showNewPassword ? 'text' : 'password'}
        bind:value={newPassword}
        autocomplete="new-password"
        minlength="8"
        maxlength="256"
        placeholder={m.leave_blank_to_keep_current_password()}
        class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-2 pr-10 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
      />
      <button
        type="button"
        onclick={() => (showNewPassword = !showNewPassword)}
        aria-label={showNewPassword ? m.hide_new_password() : m.show_new_password()}
        title={showNewPassword ? m.hide_new_password() : m.show_new_password()}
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
        {m.confirm_new_password()}
      </label>
      <input
        id="settings-confirm-password"
        type={showNewPassword ? 'text' : 'password'}
        bind:value={confirmPassword}
        autocomplete="new-password"
        minlength="8"
        maxlength="256"
        required
        placeholder={m.re_enter_new_password()}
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
        {m.also_revoke_all_api_tokens()}
      </label>
    {/if}
  {/if}

  <div>
    <label
      for="settings-current-password"
      class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
    >
      {m.current_password()}
    </label>
    <div class="relative">
      <input
        id="settings-current-password"
        type={showCurrentPassword ? 'text' : 'password'}
        bind:value={currentPassword}
        autocomplete="current-password"
        maxlength="256"
        placeholder={m.required_to_update_your_account()}
        class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-2 pr-10 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
      />
      <button
        type="button"
        onclick={() => (showCurrentPassword = !showCurrentPassword)}
        aria-label={showCurrentPassword ? m.hide_current_password() : m.show_current_password()}
        title={showCurrentPassword ? m.hide_current_password() : m.show_current_password()}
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
      {savingAccount ? m.updating() : m.update_account()}
    </button>
  </div>
</form>
