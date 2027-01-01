<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Fir from "./Fir.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
  /** Snow covers the fir until its lights are on; then what is left of it only lightens the needles. */
  const style = $derived(`--n:${isOpen ? 1 : 0.4};--f2:#183a42;--h2:${isOpen ? "#2f8464" : "#b7c8da"};--h3:#cfdbe6`);
</script>

<MiniFrame box="-42 -124 84 130" {size} {style}>
  <Fir {type} {color} lit={isOpen} growth={isOpen ? 0.9 : 0.3 + 0.3 * progress} delay={0} />
</MiniFrame>
