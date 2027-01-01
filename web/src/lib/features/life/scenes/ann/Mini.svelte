<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Candy from "./Candy.svelte";
  import { candy } from "./puffs";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-37 -121 74 126" {size} style="--stripe:{candy(color)}">
  <g class="sweet"><Candy {type} {color} open={isOpen} growth={isOpen ? 0.75 : 0.34 + 0.3 * progress} delay={0} /></g>
</MiniFrame>

<style>
  /* The pale stripes of the stick are as pale as the card. */
  .sweet :global(.stem path + path) {
    stroke: var(--stripe);
  }
</style>
