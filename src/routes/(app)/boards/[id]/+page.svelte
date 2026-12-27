<script lang="ts">
  import BoardView from '#lib/components/BoardView.svelte';

  let { data } = $props();
</script>

{#key data.boardDetail.board.id}
  <BoardView
    initialDetail={data.boardDetail}
    boardTree={data.boardTree}
    templates={data.templates}
    labels={data.labels}
    username={data.user.username}
    hasOtherUsers={data.hasOtherUsers}
    singleKeyShortcuts={data.settings.singleKeyShortcuts}
  />
{/key}
