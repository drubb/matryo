<script lang="ts">
  import ApiTokenSettings from '#lib/components/ApiTokenSettings.svelte';

  let { data } = $props();
</script>

<ApiTokenSettings hasOtherUsers={data.hasOtherUsers} />
