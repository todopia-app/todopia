<script lang="ts">
  import type { Snippet } from 'svelte';
  import { usePlanner } from '../../../../life/planner.svelte';

  /** Everything inside changes the planner, so all of it is off while the planner can only be read. */
  let { children }: { children: Snippet } = $props();
  const planner = usePlanner();
</script>

<fieldset role="presentation" disabled={planner.locked}>{@render children()}</fieldset>

<style>
  fieldset {
    display: contents;
  }
</style>
