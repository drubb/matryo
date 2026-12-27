<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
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
  title={m.choose_a_new_password()}
  text={m.this_signs_you_out_on_all_devices()}
  valid={data.valid}
  submitLabel={m.save_password()}
  onSubmit={submit}
>
  <PasswordInput id="password" label={m.new_password()} bind:value={password} />
</AccountLinkPage>
