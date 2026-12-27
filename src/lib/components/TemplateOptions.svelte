<script lang="ts">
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
    {tpl.name}{tpl.owner ? ` by ${personName(tpl.owner)}` : ''} ({tpl.columns.length}
    {tpl.columns.length === 1 ? 'column' : 'columns'}{tpl.entryCount === 0 || columnsOnly
      ? ''
      : `, ${tpl.entryCount} ${tpl.entryCount === 1 ? 'entry' : 'entries'}`})
  </option>
{/snippet}

{#if fromOthers.length === 0}
  {#each own as tpl (tpl.id)}{@render option(tpl)}{/each}
{:else}
  {#if own.length > 0}
    <optgroup label="Your templates">
      {#each own as tpl (tpl.id)}{@render option(tpl)}{/each}
    </optgroup>
  {/if}
  <optgroup label="From other people">
    {#each fromOthers as tpl (tpl.id)}{@render option(tpl)}{/each}
  </optgroup>
{/if}
