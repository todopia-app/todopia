<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Sprig from "./Sprig.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
</script>

<MiniFrame box="-40 -112 80 118" {size} style="--n:.12">
  <Sprig {type} {color} share={progress} isOpen={progress >= 1} growth={0.9} delay={0} />
</MiniFrame>
