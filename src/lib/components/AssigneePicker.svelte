<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { apiRequest } from '#lib/api.js';
  import { personName } from '#lib/people.js';
  import type { BoardMembers, Person } from '#lib/types.js';

  let {
    boardId,
    assigned,
    selected = $bindable(),
  }: {
    /** The board whose members can be assigned. */
    boardId: string;
    /** People who are assigned already, shown until the full list is there. */
    assigned: Person[];
    selected: number[];
  } = $props();

  let members = $state.raw<Person[]>([]);
  let error = $state('');
  let people = $derived.by(() => {
    // Someone with access on several levels is listed several times.
    const byId = new Map([...members, ...assigned].map((p) => [p.id, p]));
    return [...byId.values()].toSorted((a, b) => personName(a).localeCompare(personName(b)));
  });

  $effect(() => {
    apiRequest<BoardMembers>(`/api/boards/${encodeURIComponent(boardId)}/members`).then(
      (res) => (members = [res.owner, ...res.members.map((member) => member.person)]),
      (err: unknown) => {
        error = err instanceof Error ? err.message : m.failed_to_load_the_people_on_this();
      },
    );
  });

  function toggle(id: number) {
    selected = selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id];
  }
</script>

<fieldset class="min-w-0">
  <legend class="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
    {m.assigned_to()}
  </legend>
  <div class="kanban-scroll flex max-h-32 flex-wrap gap-x-4 gap-y-1.5 overflow-y-auto p-0.5">
    {#each people as person (person.id)}
      <label
        title={person.displayName ? `${person.displayName} (${person.username})` : person.username}
        class="inline-flex max-w-full cursor-pointer items-center gap-1.5 text-sm text-[var(--text-primary)]"
      >
        <input
          type="checkbox"
          checked={selected.includes(person.id)}
          onchange={() => toggle(person.id)}
          class="h-4 w-4 shrink-0 accent-[var(--accent)]"
        />
        <span class="truncate">{personName(person)}</span>
      </label>
    {/each}
  </div>
  {#if error}
    <p role="alert" class="mt-1.5 text-xs text-[var(--danger)]">{error}</p>
  {/if}
</fieldset>
