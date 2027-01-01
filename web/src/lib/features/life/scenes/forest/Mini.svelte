<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Mushroom from "./Mushroom.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-42 -110 84 120" {size} style="--n:.6;--g1:#83b364;--g2:#4c7f51">
  <Mushroom {type} {color} share={progress} {isOpen} growth={0.93} delay={0} />
</MiniFrame>
