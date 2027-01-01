<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Lantern from "./Lantern.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-32 -106 64 110" {size} style="--c1:#9b7a60;--c2:#5e4a3c">
  <Lantern {type} {color} share={progress} lit={isOpen} growth={isOpen ? 0.74 : 0.34 + 0.25 * progress} delay={0} />
</MiniFrame>
