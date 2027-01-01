<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Herb from "./Herb.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-37 -128 74 132" {size} style="--paper:#fcf5e8;--line:#3b3027;--pencil:#756b5b;--sap:#86a85c">
  <Herb {type} {color} painted={isOpen} growth={isOpen ? 0.84 : 0.34 + 0.3 * progress} delay={0} />
</MiniFrame>
