<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import TubeFlower from "./TubeFlower.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-35 -128 70 137" {size}>
  <TubeFlower {type} {color} share={progress} isLit={isOpen} growth={0.9} delay={0} />
</MiniFrame>
