<!-- The pinboard itself; its heading is the section's. -->
<script lang="ts">
  import Vision from "../../lib/features/life/pages/vision/Vision.svelte";
</script>

<div class="board"><Vision /></div>

<style>
  .board > :global(:not(.vb)) {
    display: none;
  }
</style>
