<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { apiRequest } from '#lib/api.js';
  import AccountLinkPage from '#lib/components/AccountLinkPage.svelte';
  import PasswordInput from '#lib/components/PasswordInput.svelte';

  let { data } = $props();

  let password = $state('');

  async function submit() {
    await apiRequest('/api/auth/reset', {
      method: 'POST',
      body: JSON.stringify({ token: page.params.token, password }),
    });
    await goto('/login', { invalidateAll: true, replaceState: true });
  }
</script>

<AccountLinkPage
  title="Choose a new password"
  text="This signs you out on all devices and revokes your browser extension token."
  valid={data.valid}
  submitLabel="Save password"
  onSubmit={submit}
>
  <PasswordInput id="password" label="New password" bind:value={password} />
</AccountLinkPage>
