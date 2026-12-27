<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { Copy, KeyRound, Trash2, Users, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { AccountInvite, UserAccount, UserRole } from '#lib/types.js';
  import Modal from './Modal.svelte';

  let {
    open,
    currentUsername,
    onClose,
  }: { open: boolean; currentUsername: string; onClose: () => void } = $props();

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

  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      link = null;
      deleting = null;
      error = '';
      note = '';
      inviteRole = 'user';
      loaded = false;
      void run(async () => {});
    }
    wasOpen = open;
  });

  async function run(request: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await request();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Something went wrong';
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
      error ||= err instanceof Error ? err.message : 'Failed to load accounts';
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
      // Admins who demote themselves lose access to this dialog
      if (user.username === currentUsername) {
        onClose();
        await invalidateAll();
      }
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
    const label = note.trim() ? `Invite for ${note.trim()}` : 'Invite';
    void createLink(`${label}. Works once, for 7 days.`, '/api/admin/invites', {
      note,
      role: inviteRole,
    });
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toasts.show('Link copied', 'success');
    } catch {
      error = 'Could not copy automatically. Select the link and copy it manually.';
    }
  }

  const formatDate = (utc: string) =>
    new Date(`${utc.replace(' ', 'T')}Z`).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const buttonClass =
    'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50';
</script>

<Modal {open} title="Users" {onClose}>
  {#snippet icon()}<Users class="h-4 w-4" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.7)] space-y-5 overflow-y-auto px-6 py-5"
  >
    {#if link}
      <div
        class="space-y-2 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent-soft)]/40 p-3"
      >
        <label for="account-link" class="block text-xs font-medium text-[var(--text-primary)]">
          {link.label} Send it yourself, it is shown only now.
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
            Copy
          </button>
        </div>
      </div>
    {/if}

    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}

    {#if !loaded}
      <p class="text-sm text-[var(--text-secondary)]">Loading…</p>
    {/if}

    <ul class="space-y-2">
      {#each users as user (user.id)}
        <li class="rounded-lg border border-[var(--border)] px-3 py-2">
          <div class="flex flex-wrap items-center gap-2">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-[var(--text-primary)]">
                {nameOf(user)}{user.username === currentUsername ? ' (you)' : ''}
              </p>
              <p class="truncate text-xs text-[var(--text-secondary)]">
                {user.username}{user.disabled ? ' · disabled' : ''}
              </p>
            </div>
            <select
              value={user.role}
              disabled={busy}
              aria-label={`Role of ${user.username}`}
              onchange={(e) => changeRole(user, e.currentTarget)}
              class={fieldClass}
            >
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
            {#if user.username !== currentUsername}
              <button
                type="button"
                disabled={busy}
                onclick={() => update(user, { disabled: !user.disabled })}
                aria-label={`${user.disabled ? 'Enable' : 'Disable'} ${user.username}`}
                class={buttonClass}
              >
                {user.disabled ? 'Enable' : 'Disable'}
              </button>
              <button
                type="button"
                disabled={busy}
                onclick={() =>
                  createLink(
                    `Password reset for ${user.username}. Works once, for 24 hours.`,
                    `/api/admin/users/${user.id}/reset-link`,
                  )}
                aria-label={`Create password reset link for ${user.username}`}
                title="Create password reset link"
                class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
              >
                <KeyRound class="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={busy}
                onclick={() => (deleting = user)}
                aria-label={`Delete ${user.username}`}
                title="Delete account"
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
                Delete <strong>{user.username}</strong> with all their boards, labels, templates,
                and trash?
                {#if user.sharedBoards > 0}
                  {user.sharedBoards === 1
                    ? 'One of these boards is shared and disappears'
                    : `${user.sharedBoards} of these boards are shared and disappear`} for everyone.
                {/if}
                {#if user.sharedTemplates > 0}
                  Nobody can use the {user.sharedTemplates === 1 ? 'template' : 'templates'} they offer
                  to everyone anymore.
                {/if}
                This cannot be undone. Disabling the account keeps everything.
              </p>
              <div class="flex justify-end gap-2">
                <button type="button" onclick={() => (deleting = null)} class={buttonClass}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => remove(user)}
                  class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90"
                >
                  Delete account
                </button>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>

    <section class="space-y-3 border-t border-[var(--border)] pt-4">
      <div>
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">Invite someone</h2>
        <p class="mt-0.5 text-xs text-[var(--text-secondary)]">
          Matryo does not send email. You get a link to pass on, for example in a chat.
        </p>
      </div>
      <form onsubmit={invite} class="flex flex-wrap items-center gap-2">
        <input
          type="text"
          bind:value={note}
          maxlength="80"
          aria-label="Note for this invite"
          placeholder="Who is it for? (optional)"
          class={['min-w-0 flex-1', fieldClass]}
        />
        <select bind:value={inviteRole} aria-label="Role of the new account" class={fieldClass}>
          <option value="user">User</option>
          <option value="admin">Admin</option>
        </select>
        <button
          type="submit"
          disabled={busy}
          class="cursor-pointer rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          Create link
        </button>
      </form>
      {#if invites.length > 0}
        <ul aria-label="Open invites" class="space-y-1">
          {#each invites as item (item.id)}
            <li
              class="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]"
            >
              <span class="min-w-0 truncate">
                {item.note || 'Invite without a note'} ({item.role}), until {formatDate(
                  item.expiresAt,
                )}
              </span>
              <button
                type="button"
                disabled={busy}
                onclick={() =>
                  run(async () => {
                    await apiRequest(`/api/admin/invites/${item.id}`, { method: 'DELETE' });
                    link = null;
                  })}
                aria-label={`Cancel invite ${item.note || 'without a note'}`}
                title="Cancel invite"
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
</Modal>
