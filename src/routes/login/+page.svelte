<script lang="ts">
  import { goto } from '$app/navigation';
  import { Eye, EyeOff } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { rememberSignIn } from '#lib/push.js';
  import MatryoLogo from '#lib/components/MatryoLogo.svelte';
  import ThemeToggle from '#lib/components/ThemeToggle.svelte';

  let { data } = $props();

  let setupCompletedOverride = $state(false);
  let needsSetup = $derived(data.needsSetup && !setupCompletedOverride);
  let username = $state('');
  let password = $state('');
  let setupCode = $state('');
  let showPassword = $state(false);
  let submitting = $state(false);
  let error = $state('');

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (submitting) return;
    error = '';
    submitting = true;
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = needsSetup
        ? { username: username.trim(), password, setupCode: setupCode.trim() }
        : { username: username.trim(), password };
      await apiRequest(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      // Browsers keep what comes after the `#` when the server sends them here
      rememberSignIn();
      await goto(data.next + location.hash, { invalidateAll: true });
    } catch (err) {
      error = err instanceof Error ? err.message : 'Authentication failed';
      if (needsSetup && error.toLowerCase().includes('already been created')) {
        setupCompletedOverride = true;
      }
    } finally {
      submitting = false;
    }
  }
</script>

<div class="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-app)] p-4">
  <header class="fixed top-[calc(1rem+var(--safe-top))] right-[calc(1rem+var(--safe-right))]">
    <ThemeToggle />
  </header>

  <main
    class="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-7 shadow-lg"
  >
    <div class="mb-6 flex flex-col items-center text-center">
      <MatryoLogo size={42} />
      <h1 class="mt-3 text-xl font-bold tracking-tight text-[var(--text-primary)]">
        {needsSetup ? 'Set up Matryo' : 'Sign in to Matryo'}
      </h1>
      <p class="mt-1 text-sm text-[var(--text-secondary)]">
        {needsSetup
          ? 'Create the first account. It manages this server and can invite others.'
          : 'Nested Kanban boards for your workspace.'}
      </p>
    </div>

    <form onsubmit={handleSubmit} class="space-y-4">
      {#if needsSetup}
        <div>
          <label
            for="setup-code"
            class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Setup code
          </label>
          <input
            id="setup-code"
            name="setupCode"
            type="text"
            autocomplete="one-time-code"
            spellcheck="false"
            autocapitalize="characters"
            autocorrect="off"
            enterkeyhint="next"
            required
            maxlength="64"
            bind:value={setupCode}
            placeholder="XXXX-XXXX-XXXX"
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 font-mono text-sm tracking-wider text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
          <p class="mt-1 text-xs text-[var(--text-muted)]">
            Check the server logs for your one-time setup code (or set
            <code class="rounded bg-[var(--bg-muted)] px-1 font-mono">MATRYO_SETUP_CODE</code>).
          </p>
        </div>
      {/if}

      <div>
        <label for="username" class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
          Username
        </label>
        <input
          id="username"
          name="username"
          type="text"
          autocomplete="username"
          spellcheck="false"
          autocapitalize="off"
          autocorrect="off"
          enterkeyhint="next"
          required
          minlength={needsSetup ? 2 : 1}
          maxlength="64"
          bind:value={username}
          placeholder="Your username"
          class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
      </div>

      <div>
        <label for="password" class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
          Password
        </label>
        <div class="relative">
          <input
            id="password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            autocomplete={needsSetup ? 'new-password' : 'current-password'}
            enterkeyhint="done"
            required
            minlength={needsSetup ? 8 : 1}
            maxlength="256"
            bind:value={password}
            placeholder={needsSetup ? 'At least 8 characters' : 'Your password'}
            class="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-app)] py-2 pr-10 pl-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onclick={() => (showPassword = !showPassword)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            title={showPassword ? 'Hide password' : 'Show password'}
            class="absolute inset-y-0 right-0 inline-flex w-10 cursor-pointer items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {#if showPassword}
              <EyeOff class="h-4 w-4" />
            {:else}
              <Eye class="h-4 w-4" />
            {/if}
          </button>
        </div>
      </div>

      {#if !needsSetup}
        <p class="text-xs text-[var(--text-secondary)]">
          Forgot your password? An admin of this server can give you a reset link.
        </p>
      {/if}

      {#if error}
        <p
          role="alert"
          class="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
        >
          {error}
        </p>
      {/if}

      <button
        type="submit"
        disabled={submitting}
        class="w-full cursor-pointer rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {#if submitting}
          {needsSetup ? 'Creating account…' : 'Signing in…'}
        {:else}
          {needsSetup ? 'Create Account' : 'Sign In'}
        {/if}
      </button>
    </form>
  </main>
</div>
