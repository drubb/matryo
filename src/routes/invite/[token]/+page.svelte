<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { apiRequest } from '#lib/api.js';
  import AccountLinkPage from '#lib/components/AccountLinkPage.svelte';
  import PasswordInput from '#lib/components/PasswordInput.svelte';

  let { data } = $props();

  let username = $state('');
  let displayName = $state('');
  let password = $state('');

  const inputClass =
    'w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';

  async function submit() {
    await apiRequest('/api/auth/invite', {
      method: 'POST',
      body: JSON.stringify({ token: page.params.token, username, displayName, password }),
    });
    await goto('/', { invalidateAll: true, replaceState: true });
  }
</script>

<AccountLinkPage
  title={m.join_matryo()}
  text={m.choose_how_you_want_to_sign_in()}
  valid={data.valid}
  submitLabel={m.create_account_button()}
  onSubmit={submit}
>
  <div>
    <label for="username" class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
      {m.username()}
    </label>
    <input
      id="username"
      type="text"
      autocomplete="username"
      spellcheck="false"
      autocapitalize="off"
      autocorrect="off"
      required
      minlength="2"
      maxlength="64"
      aria-describedby="username-hint"
      bind:value={username}
      class={inputClass}
    />
    <p id="username-hint" class="mt-1 text-xs text-[var(--text-secondary)]">
      {m.other_users_of_this_server_may_see()}
    </p>
  </div>
  <div>
    <label for="display-name" class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
      {m.display_name_optional()}
    </label>
    <input
      id="display-name"
      type="text"
      autocomplete="name"
      maxlength="80"
      bind:value={displayName}
      class={inputClass}
    />
  </div>
  <PasswordInput id="password" bind:value={password} />
</AccountLinkPage>
