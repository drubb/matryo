<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { Eye, EyeOff } from '@lucide/svelte';

  let {
    id,
    label = m.password(),
    value = $bindable(),
  }: { id: string; label?: string; value: string } = $props();

  let visible = $state(false);
</script>

<div>
  <label for={id} class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
    {label}
  </label>
  <div class="relative">
    <input
      {id}
      type={visible ? 'text' : 'password'}
      autocomplete="new-password"
      required
      minlength="8"
      maxlength="256"
      bind:value
      placeholder={m.at_least_8_characters()}
      class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-2 pr-10 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
    />
    <button
      type="button"
      onclick={() => (visible = !visible)}
      aria-label={visible ? m.hide_password() : m.show_password()}
      title={visible ? m.hide_password() : m.show_password()}
      class="absolute inset-y-0 right-0 inline-flex w-10 cursor-pointer items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
    >
      {#if visible}
        <EyeOff class="h-4 w-4" />
      {:else}
        <Eye class="h-4 w-4" />
      {/if}
    </button>
  </div>
</div>
