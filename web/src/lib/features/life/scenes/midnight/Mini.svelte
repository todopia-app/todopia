<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import StarFlower from "./StarFlower.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-37 -124 74 127" {size}>
  <StarFlower {type} {color} bloom={isOpen} growth={isOpen ? 0.88 : 0.36 + 0.3 * progress} delay={0} />
</MiniFrame>
