<script lang="ts">
  import { useLook, type MiniProps } from '../look.svelte';
  import MiniFlower from './MiniFlower.svelte';
  import MiniFrame from './MiniFrame.svelte';

  /** A habit's plant as the theme on screen grows it, small enough for a card. Its place is kept until the theme is here. */
  let props: MiniProps = $props();
  const look = useLook();
</script>

{#if look.Mini}
  <look.Mini {...props} />
{:else if look.Mini === null}
  <MiniFlower {...props} />
{:else}
  <MiniFrame box="0 0 1 1" size={props.size} />
{/if}
