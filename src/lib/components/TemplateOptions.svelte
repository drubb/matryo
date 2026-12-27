<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import { personName } from '#lib/people.js';
  import type { BoardTemplate } from '#lib/types.js';

  /** The options of a `<select>` for templates. */
  let {
    templates,
    needsColumns = false,
    columnsOnly = false,
  }: {
    templates: BoardTemplate[];
    /** Whether templates without columns cannot be chosen. */
    needsColumns?: boolean;
    /** Whether the entries in templates are not used. */
    columnsOnly?: boolean;
  } = $props();

  let own = $derived(templates.filter((t) => !t.owner));
  let fromOthers = $derived(templates.filter((t) => t.owner));
</script>

{#snippet option(tpl: BoardTemplate)}
  <option value={tpl.id} disabled={needsColumns && tpl.columns.length === 0}>
    {tpl.owner ? m.name_by_person({ name: tpl.name, person: personName(tpl.owner) }) : tpl.name} ({m.count_columns(
      { count: tpl.columns.length },
    )}{tpl.entryCount === 0 || columnsOnly
      ? ''
      : `, ${m.count_entries({ count: tpl.entryCount })}`})
  </option>
{/snippet}

{#if fromOthers.length === 0}
  {#each own as tpl (tpl.id)}{@render option(tpl)}{/each}
{:else}
  {#if own.length > 0}
    <optgroup label={m.your_templates()}>
      {#each own as tpl (tpl.id)}{@render option(tpl)}{/each}
    </optgroup>
  {/if}
  <optgroup label={m.from_other_people()}>
    {#each fromOthers as tpl (tpl.id)}{@render option(tpl)}{/each}
  </optgroup>
{/if}
