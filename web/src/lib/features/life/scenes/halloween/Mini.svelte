<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Pumpkin from "./Pumpkin.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-47 -92 94 97" {size} style="--n:.35">
  <Pumpkin {type} {color} lit={isOpen} growth={isOpen ? 1.36 : 0.4 + 0.3 * progress} delay={0} />
</MiniFrame>
