<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Bonsai from "./Bonsai.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const isOpen = $derived(progress >= 1);
</script>

<MiniFrame box="-42 -118 84 124" {size} style="--n:0">
  <Bonsai form={type} {color} bloom={isOpen} growth={isOpen ? 1 : 0.4 + 0.3 * progress} pot={0} delay={0} />
</MiniFrame>
