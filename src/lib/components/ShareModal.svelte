<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { goto, invalidateAll } from '$app/navigation';
  import { Globe, LogOut, UserPlus, Users, X } from '@lucide/svelte';
  import { apiRequest } from '#lib/api.js';
  import { personName } from '#lib/people.js';
  import { toasts } from '#lib/toast.svelte.js';
  import type { BoardMembers, MemberRole, Person } from '#lib/types.js';
  import Modal from './Modal.svelte';
  import PublicLinkSettings from './PublicLinkSettings.svelte';

  let {
    open,
    boardId,
    boardTitle,
    isOwner,
    isPublic,
    currentUsername,
    onClose,
  }: {
    open: boolean;
    boardId: string;
    boardTitle: string;
    isOwner: boolean;
    /** Whether a public link shows the board. */
    isPublic: boolean;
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
    data?.members.some(
      (member) => !member.inherited && member.person.username === currentUsername,
    ) ?? false,
  );
  /** Everyone who would gain something from being added here. */
  let candidates = $derived(
    people.filter(
      (p) =>
        !data?.members.some(
          (member) => member.person.id === p.id && (!member.inherited || member.role === 'editor'),
        ),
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
      error = err instanceof Error ? err.message : m.something_went_wrong();
    }
    try {
      [data, people] = await Promise.all([
        apiRequest<BoardMembers>(`/api/boards/${encodeURIComponent(boardId)}/members`),
        isOwner
          ? apiRequest<{ people: Person[] }>('/api/users').then((res) => res.people)
          : Promise.resolve([]),
      ]);
    } catch (err) {
      error ||= err instanceof Error ? err.message : m.failed_to_load();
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
    const stored = data?.members.find(
      (member) => !member.inherited && member.person.id === person.id,
    );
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
      toasts.show(m.you_left_board_title({ board_title: boardTitle }), 'success');
    } catch (err) {
      error = err instanceof Error ? err.message : m.failed_to_leave();
    }
    busy = false;
  }

  const roleText = (role: MemberRole) => (role === 'editor' ? m.can_edit() : m.can_view());

  const fieldClass =
    'rounded-lg border border-[var(--border)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]';
  const buttonClass =
    'inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50';
</script>

{#snippet name(person: Person)}
  <!-- Gets its own row if there is no space for it next to the buttons -->
  <div class="min-w-0 flex-1 basis-32" title={personName(person)}>
    <p class="truncate text-sm font-medium text-[var(--text-primary)]">
      {personName(person)}{person.username === currentUsername ? ` ${m.you_in_brackets()}` : ''}
    </p>
    {#if person.displayName}
      <p class="truncate text-xs text-[var(--text-secondary)]">{person.username}</p>
    {/if}
  </div>
{/snippet}

<Modal {open} title={isOwner ? m.share() : m.shared_with()} {onClose}>
  {#snippet icon()}<Users class="h-4 w-4" />{/snippet}
  <div
    class="kanban-scroll max-h-[calc(var(--safe-height)*0.7)] space-y-5 overflow-y-auto px-6 py-5"
  >
    <p class="text-sm text-[var(--text-secondary)]">
      {m.access_to_board_title_includes_everything_inside({ board_title: boardTitle })}
    </p>

    {#if error}
      <p role="alert" class="text-xs text-[var(--danger)]">{error}</p>
    {/if}

    {#if data}
      {#if isOwner}
        <section class="space-y-2">
          <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.add_people()}</h2>
          {#if people.length === 0}
            <p class="text-xs text-[var(--text-secondary)]">
              {m.nobody_else_has_an_account_on_this()}
            </p>
          {:else}
            <div class="flex items-center gap-2">
              <input
                type="search"
                bind:value={query}
                aria-label={m.search_people()}
                placeholder={m.search_people_placeholder()}
                class={['min-w-0 flex-1', fieldClass]}
              />
              <select
                bind:value={newRole}
                aria-label={m.access_for_new_people()}
                class={fieldClass}
              >
                <option value="editor">{m.can_edit()}</option>
                <option value="viewer">{m.can_view()}</option>
              </select>
            </div>
            <ul aria-label={m.people_to_add()} class="space-y-1">
              {#each matches.slice(0, MAX_SUGGESTIONS) as person (person.id)}
                <li class="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1">
                  {@render name(person)}
                  <button
                    type="button"
                    disabled={busy}
                    onclick={() => setRole(person, newRole)}
                    aria-label={m.add_person({ person: personName(person) })}
                    class={buttonClass}
                  >
                    <UserPlus class="h-3.5 w-3.5" aria-hidden="true" />
                    {m.add()}
                  </button>
                </li>
              {/each}
            </ul>
            {#if matches.length === 0}
              <p class="px-2 text-xs text-[var(--text-secondary)]">
                {query.trim() ? m.no_matching_people() : m.everyone_has_access_already()}
              </p>
            {:else if matches.length > MAX_SUGGESTIONS}
              <p class="px-2 text-xs text-[var(--text-secondary)]">
                {m.count_more_search_to_find_them({
                  count: matches.length - MAX_SUGGESTIONS,
                })}
              </p>
            {/if}
          {/if}
        </section>
      {/if}

      <section class={['space-y-2', isOwner && 'border-t border-[var(--border)] pt-4']}>
        <h2 class="text-sm font-semibold text-[var(--text-primary)]">{m.people_with_access()}</h2>
        <ul class="space-y-2">
          <li
            class="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--text-secondary)]"
          >
            {@render name(data.owner)}
            {m.owner()}
          </li>
          {#each data.members as member (`${member.person.id}-${member.inherited}`)}
            <li
              class="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--text-secondary)]"
            >
              {@render name(member.person)}
              {#if member.inherited}
                <span class="max-w-48 text-right">
                  {roleText(member.role)}
                  {member.via
                    ? m.through_board({ board: member.via })
                    : m.through_a_board_around_this_one()}
                </span>
              {:else if isOwner}
                <select
                  value={member.role}
                  disabled={busy}
                  aria-label={m.access_of_person({ person: personName(member.person) })}
                  onchange={(e) => changeRole(member.person, e.currentTarget)}
                  class={fieldClass}
                >
                  <option value="editor">{m.can_edit()}</option>
                  <option value="viewer">{m.can_view()}</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onclick={() => remove(member.person)}
                  aria-label={m.remove_person({ person: personName(member.person) })}
                  title={m.remove_access()}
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

      {#if isOwner}
        <PublicLinkSettings {boardId} />
      {:else if isPublic}
        <p class="flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
          <Globe class="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {m.public_anyone_with_the_link_can_view()}
        </p>
      {/if}

      {#if canLeave}
        <div class="flex flex-wrap items-center justify-end gap-2">
          {#if confirmingLeave}
            <p class="min-w-0 flex-1 text-xs text-[var(--text-primary)]">
              {m.only_the_owner_can_give_you_access()}
            </p>
            <button type="button" onclick={() => (confirmingLeave = false)} class={buttonClass}>
              {m.cancel()}
            </button>
            <button
              type="button"
              disabled={busy}
              onclick={leave}
              class="cursor-pointer rounded-lg bg-[var(--danger)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:opacity-90 disabled:opacity-50"
            >
              {m.leave_now()}
            </button>
          {:else}
            <button type="button" onclick={() => (confirmingLeave = true)} class={buttonClass}>
              <LogOut class="h-3.5 w-3.5" aria-hidden="true" />
              {m.leave_board()}
            </button>
          {/if}
        </div>
      {/if}
    {:else if !error}
      <p class="text-sm text-[var(--text-secondary)]">{m.loading()}</p>
    {/if}
  </div>
</Modal>
