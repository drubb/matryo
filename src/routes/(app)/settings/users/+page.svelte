<script lang="ts">
  import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { getFormatLocale } from '#lib/format-locale.js';
  import { onMount } from 'svelte';
  import { invalidateAll } from '$app/navigation';
  import { Copy, KeyRound, Trash2, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { AccountInvite, UserAccount, UserRole } from '#lib/types.js';

  let { data } = $props();

  let currentUsername = $derived(data.user.username);

  let users = $state.raw<UserAccount[]>([]);
  let invites = $state.raw<AccountInvite[]>([]);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state('');
  let deleting = $state<UserAccount | null>(null);
  let note = $state('');
  let inviteRole = $state<UserRole>('user');
  /** The link that was just created. The server cannot show it again. */
  let link = $state<{ label: string; url: string } | null>(null);

  onMount(() => void run(async () => {}));

  async function run(request: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await request();
    } catch (err) {
      error = err instanceof Error ? err.message : m.something_went_wrong();
    }
    // Also after a failure, so the fields show the stored values again.
    try {
      const res = await apiRequest<{ users: UserAccount[]; invites: AccountInvite[] }>(
        '/api/admin/users',
      );
      users = res.users;
      invites = res.invites;
      loaded = true;
    } catch (err) {
      error ||= err instanceof Error ? err.message : m.failed_to_load_accounts();
    }
    busy = false;
  }

  const nameOf = (user: UserAccount) => user.displayName || user.username;

  const update = (user: UserAccount, patch: { role?: UserRole; disabled?: boolean }) =>
    run(async () => {
      await apiRequest(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      // Admins who demote themselves lose access to this page, which leads them elsewhere
      if (user.username === currentUsername) await invalidateAll();
    });

  async function changeRole(user: UserAccount, select: HTMLSelectElement) {
    await update(user, { role: select.value as UserRole });
    // After a refused change, the stored role is the same as before, so nothing else resets this.
    select.value = users.find((u) => u.id === user.id)?.role ?? user.role;
  }

  const remove = (user: UserAccount) =>
    run(async () => {
      deleting = null;
      link = null;
      await apiRequest(`/api/admin/users/${user.id}`, { method: 'DELETE' });
    });

  const createLink = (label: string, path: string, body?: unknown) =>
    run(async () => {
      const res = await apiRequest<{ path: string }>(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      link = { label, url: `${location.origin}${res.path}` };
      note = '';
    });

  function invite(e: SubmitEvent) {
    e.preventDefault();
    const label = note.trim() ? m.invite_for_name({ name: note.trim() }) : m.invite();
    void createLink(m.label_works_once_for_7_days({ label }), '/api/admin/invites', {
      note,
      role: inviteRole,
    });
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toasts.show(m.link_copied(), 'success');
    } catch {
      error = m.could_not_copy_automatically_select_the_link();
    }
  }

  const formatDate = (utc: string) =>
    new Date(`${utc.replace(' ', 'T')}Z`).toLocaleDateString(getFormatLocale(), {
      month: 'short',
      day: 'numeric',
    });

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const buttonClass =
    'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50';
</script>

<div class="space-y-5">
  <div>
    <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.users()}</h2>
    <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
      {m.invite_people_and_manage_their_accounts_everyone()}
    </p>
  </div>
  {#if link}
    <div
      class="space-y-2 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent-soft)]/40 p-3"
    >
      <label for="account-link" class="block text-xs font-medium text-[var(--text-primary)]">
        {m.label_send_it_yourself_it_is_shown({ label: link.label })}
      </label>
      <div class="flex items-center gap-2">
        <input
          id="account-link"
          type="text"
          readonly
          value={link.url}
          onfocus={(e) => e.currentTarget.select()}
          class="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
        />
        <button type="button" onclick={copyLink} class={buttonClass}>
          <Copy class="h-3.5 w-3.5" />
          {m.copy()}
        </button>
      </div>
    </div>
  {/if}

  {#if error}
    <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
  {/if}

  {#if !loaded}
    <p class="text-sm text-[var(--text-secondary)]">{m.loading()}</p>
  {/if}

  <ul class="space-y-2">
    {#each users as user (user.id)}
      <li class="rounded-lg border border-[var(--border)] px-3 py-2">
        <div class="flex flex-wrap items-center gap-2">
          <!-- Gets its own row if there is no space for it next to the buttons -->
          <div class="min-w-0 flex-1 basis-40" title={nameOf(user)}>
            <p class="truncate text-sm font-medium text-[var(--text-primary)]">
              {nameOf(user)}{user.username === currentUsername ? ` ${m.you_in_brackets()}` : ''}
            </p>
            <p class="truncate text-xs text-[var(--text-secondary)]">
              {user.username}{user.disabled ? ` · ${m.disabled_word()}` : ''}{user.isFirstAdmin
                ? ` · ${m.first_admin()}`
                : ''}
            </p>
          </div>
          <select
            value={user.role}
            disabled={busy || user.isFirstAdmin}
            title={user.isFirstAdmin ? m.the_first_admin_always_stays_an_admin() : undefined}
            aria-label={m.role_of_username({ username: user.username })}
            onchange={(e) => changeRole(user, e.currentTarget)}
            class={[fieldClass, user.isFirstAdmin && 'cursor-not-allowed opacity-60']}
          >
            <option value="user">{m.user()}</option>
            <option value="admin">{m.admin()}</option>
          </select>
          {#if user.username !== currentUsername && !user.isFirstAdmin}
            <button
              type="button"
              disabled={busy}
              onclick={() => update(user, { disabled: !user.disabled })}
              aria-label={`${user.disabled ? m.enable() : m.disable()} ${user.username}`}
              class={buttonClass}
            >
              {user.disabled ? m.enable() : m.disable()}
            </button>
            <button
              type="button"
              disabled={busy}
              onclick={() =>
                createLink(
                  m.password_reset_for_username_works_once_for({ username: user.username }),
                  `/api/admin/users/${user.id}/reset-link`,
                )}
              aria-label={m.create_password_reset_link_for_username({ username: user.username })}
              title={m.create_password_reset_link()}
              class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
            >
              <KeyRound class="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={busy}
              onclick={() => (deleting = user)}
              aria-label={m.delete_username({ username: user.username })}
              title={m.delete_account()}
              class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          {/if}
        </div>
        {#if deleting?.id === user.id}
          <div
            class="mt-2 space-y-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)]/60 p-3"
          >
            <p class="text-xs text-[var(--text-primary)]">
              <ParaglideMessage
                message={m.delete_username_with_all_their_boards_labels}
                inputs={{ username: user.username }}
              >
                {#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}
              </ParaglideMessage>
              {#if user.sharedBoards > 0}
                {m.shared_boards_disappear({ count: user.sharedBoards })}
              {/if}
              {#if user.sharedTemplates > 0}
                {m.nobody_can_use_the_templates({ count: user.sharedTemplates })}
              {/if}
              {m.this_cannot_be_undone_disabling_the_account()}
            </p>
            <div class="flex justify-end gap-2">
              <button type="button" onclick={() => (deleting = null)} class={buttonClass}>
                {m.cancel()}
              </button>
              <button
                type="button"
                disabled={busy}
                onclick={() => remove(user)}
                class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90"
              >
                {m.delete_account()}
              </button>
            </div>
          </div>
        {/if}
      </li>
    {/each}
  </ul>

  <section class="space-y-3 border-t border-[var(--border)] pt-4">
    <div>
      <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.invite_someone()}</h2>
      <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
        {m.matryo_does_not_send_email_you_get()}
      </p>
    </div>
    <form onsubmit={invite} class="flex flex-wrap items-center gap-2">
      <input
        type="text"
        bind:value={note}
        maxlength="80"
        aria-label={m.note_for_this_invite()}
        placeholder={m.who_is_it_for_optional()}
        class={['min-w-0 flex-1 basis-40', fieldClass]}
      />
      <select bind:value={inviteRole} aria-label={m.role_of_the_new_account()} class={fieldClass}>
        <option value="user">{m.user()}</option>
        <option value="admin">{m.admin()}</option>
      </select>
      <button
        type="submit"
        disabled={busy}
        class="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
      >
        {m.create_link()}
      </button>
    </form>
    {#if invites.length > 0}
      <ul aria-label={m.open_invites()} class="space-y-1">
        {#each invites as item (item.id)}
          <li class="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <span class="min-w-0 truncate" title={item.note}>
              {m.invite_with_role_until_day({
                name: item.note || m.invite_without_a_note(),
                role: item.role === 'admin' ? m.admin() : m.user(),
                day: formatDate(item.expiresAt),
              })}
            </span>
            <button
              type="button"
              disabled={busy}
              onclick={() =>
                run(async () => {
                  await apiRequest(`/api/admin/invites/${item.id}`, { method: 'DELETE' });
                  link = null;
                })}
              aria-label={m.cancel_invite_name({ name: item.note || m.without_a_note() })}
              title={m.cancel_invite()}
              class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>
