<script lang="ts">
  import InboxSettings from '#lib/components/InboxSettings.svelte';
  import PushSettings from '#lib/components/PushSettings.svelte';
  import { saveSettings } from '#lib/settings-api.js';

  let { data } = $props();
</script>

<div class="space-y-6">
  <InboxSettings settings={data.settings} onSave={saveSettings} />
  <PushSettings userId={data.user.id} />
</div>
