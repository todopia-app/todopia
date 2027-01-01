<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Creature from "./Creature.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
</script>

<MiniFrame box="-42 -110 84 117.6" {size} style="--n:0">
  <Creature {type} {color} share={progress} isOpen={progress >= 1} growth={0.95} delay={0} />
</MiniFrame>
