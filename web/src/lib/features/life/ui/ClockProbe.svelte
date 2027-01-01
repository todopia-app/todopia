<script lang="ts">
  import { useNow } from './now.svelte';

  /** For tests: what a widget sees of the clock. */
  const now = useNow();
</script>

<output>{now.hour}</output>
