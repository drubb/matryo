<script lang="ts">
  import { goto, invalidateAll } from '$app/navigation';
  import { LogOut, UserPlus, Users, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { personName } from '#lib/people.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { BoardMembers, MemberRole, Person } from '#lib/types.js';
  import Modal from './Modal.svelte';

  let {
    open,
    boardId,
    boardTitle,
    isOwner,
    currentUsername,
    onClose,
  }: {
    open: boolean;
    boardId: string;
    boardTitle: string;
    isOwner: boolean;
    currentUsername: string;
    onClose: () => void;
  } = $props();

  const MAX_SUGGESTIONS = 6;

  let data = $state.raw<BoardMembers | null>(null);
  let people = $state.raw<Person[]>([]);
  let query = $state('');
  let newRole = $state<MemberRole>('editor');
  let busy = $state(false);
  let error = $state('');
  let confirmingLeave = $state(false);

  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      data = null;
      query = '';
      newRole = 'editor';
      error = '';
      confirmingLeave = false;
      void run(async () => {});
    }
    wasOpen = open;
  });

  let canLeave = $derived(
    data?.members.some((m) => !m.inherited && m.person.username === currentUsername) ?? false,
  );
  /** Everyone who would gain something from being added here. */
  let candidates = $derived(
    people.filter(
      (p) =>
        !data?.members.some((m) => m.person.id === p.id && (!m.inherited || m.role === 'editor')),
    ),
  );
  let matches = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return candidates.filter(
      (p) => p.username.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q),
    );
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
    try {
      [data, people] = await Promise.all([
        apiRequest<BoardMembers>(`/api/boards/${encodeURIComponent(boardId)}/members`),
        isOwner
          ? apiRequest<{ people: Person[] }>('/api/users').then((res) => res.people)
          : Promise.resolve([]),
      ]);
    } catch (err) {
      error ||= err instanceof Error ? err.message : 'Failed to load';
    }
    busy = false;
  }

  const memberPath = (id: number | 'me') =>
    `/api/boards/${encodeURIComponent(boardId)}/members/${id}`;

  const setRole = (person: Person, role: MemberRole) =>
    run(async () => {
      await apiRequest(memberPath(person.id), { method: 'PUT', body: JSON.stringify({ role }) });
      query = '';
      await invalidateAll();
    });

  async function changeRole(person: Person, select: HTMLSelectElement) {
    await setRole(person, select.value as MemberRole);
    // After a refused change, the stored role is the same as before, so nothing else resets this.
    const stored = data?.members.find((m) => !m.inherited && m.person.id === person.id);
    if (stored) select.value = stored.role;
  }

  const remove = (person: Person) =>
    run(async () => {
      await apiRequest(memberPath(person.id), { method: 'DELETE' });
      await invalidateAll();
    });

  async function leave() {
    busy = true;
    error = '';
    try {
      await apiRequest(memberPath('me'), { method: 'DELETE' });
      onClose();
      // Leave the page first: reloading a board without access would show an error.
      await goto('/', { invalidateAll: true });
      toasts.show(`You left “${boardTitle}”`, 'success');
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to leave';
    }
    busy = false;
  }

  const roleText = (role: MemberRole) => (role === 'editor' ? 'Can edit' : 'Can view');

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const buttonClass =
    'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50';
</script>

{#snippet name(person: Person)}
  <!-- Gets its own row if there is no space for it next to the buttons -->
  <div class="min-w-0 flex-1 basis-32" title={personName(person)}>
    <p class="truncate text-sm font-medium text-[var(--text-primary)]">
      {personName(person)}{person.username === currentUsername ? ' (you)' : ''}
    </p>
    {#if person.displayName}
      <p class="truncate text-xs text-[var(--text-secondary)]">{person.username}</p>
    {/if}
  </div>
{/snippet}

<Modal {open} title={isOwner ? 'Share' : 'Shared with'} {onClose}>
  {#snippet icon()}<Users class="h-4 w-4" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.7)] space-y-5 overflow-y-auto px-6 py-5"
  >
    <p class="text-sm text-[var(--text-secondary)]">
      Access to “{boardTitle}” includes everything inside it.
    </p>

    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}

    {#if data}
      {#if isOwner}
        <section class="space-y-2">
          <h2 class="text-sm font-semibold text-[var(--text-primary)]">Add people</h2>
          {#if people.length === 0}
            <p class="text-xs text-[var(--text-secondary)]">
              Nobody else has an account on this server yet. Admins can invite people under Settings
              → Users.
            </p>
          {:else}
            <div class="flex items-center gap-2">
              <input
                type="search"
                bind:value={query}
                aria-label="Search people"
                placeholder="Search people…"
                class={['min-w-0 flex-1', fieldClass]}
              />
              <select bind:value={newRole} aria-label="Access for new people" class={fieldClass}>
                <option value="editor">Can edit</option>
                <option value="viewer">Can view</option>
              </select>
            </div>
            <ul aria-label="People to add" class="space-y-1">
              {#each matches.slice(0, MAX_SUGGESTIONS) as person (person.id)}
                <li class="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1">
                  {@render name(person)}
                  <button
                    type="button"
                    disabled={busy}
                    onclick={() => setRole(person, newRole)}
                    aria-label={`Add ${personName(person)}`}
                    class={buttonClass}
                  >
                    <UserPlus class="h-3.5 w-3.5" aria-hidden="true" />
                    Add
                  </button>
                </li>
              {/each}
            </ul>
            {#if matches.length === 0}
              <p class="px-2 text-xs text-[var(--text-secondary)]">
                {query.trim() ? 'No matching people' : 'Everyone has access already.'}
              </p>
            {:else if matches.length > MAX_SUGGESTIONS}
              <p class="px-2 text-xs text-[var(--text-secondary)]">
                {matches.length - MAX_SUGGESTIONS} more. Search to find them.
              </p>
            {/if}
          {/if}
        </section>
      {/if}

      <section class={['space-y-2', isOwner && 'border-t border-[var(--border)] pt-4']}>
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">People with access</h2>
        <ul class="space-y-2">
          <li
            class="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--text-secondary)]"
          >
            {@render name(data.owner)}
            Owner
          </li>
          {#each data.members as member (`${member.person.id}-${member.inherited}`)}
            <li
              class="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--text-secondary)]"
            >
              {@render name(member.person)}
              {#if member.inherited}
                <span class="max-w-48 text-right">
                  {roleText(member.role)}
                  {member.via ? `through “${member.via}”` : 'through a board around this one'}
                </span>
              {:else if isOwner}
                <select
                  value={member.role}
                  disabled={busy}
                  aria-label={`Access of ${personName(member.person)}`}
                  onchange={(e) => changeRole(member.person, e.currentTarget)}
                  class={fieldClass}
                >
                  <option value="editor">Can edit</option>
                  <option value="viewer">Can view</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => remove(member.person)}
                  aria-label={`Remove ${personName(member.person)}`}
                  title="Remove access"
                  class="cursor-pointer rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
                >
                  <X class="h-4 w-4" />
                </button>
              {:else}
                {roleText(member.role)}
              {/if}
            </li>
          {/each}
        </ul>
      </section>

      {#if canLeave}
        <div class="flex flex-wrap items-center justify-end gap-2">
          {#if confirmingLeave}
            <p class="min-w-0 flex-1 text-xs text-[var(--text-primary)]">
              Only the owner can give you access again.
            </p>
            <button type="button" onclick={() => (confirmingLeave = false)} class={buttonClass}>
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onclick={leave}
              class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
            >
              Leave now
            </button>
          {:else}
            <button type="button" onclick={() => (confirmingLeave = true)} class={buttonClass}>
              <LogOut class="h-3.5 w-3.5" aria-hidden="true" />
              Leave board
            </button>
          {/if}
        </div>
      {/if}
    {:else if !error}
      <p class="text-sm text-[var(--text-secondary)]">Loading…</p>
    {/if}
  </div>
</Modal>
