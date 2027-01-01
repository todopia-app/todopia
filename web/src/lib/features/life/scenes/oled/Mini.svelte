<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import World from "./World.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
</script>

<MiniFrame box="-44 -60 88 122" {size}>
  <World {type} {color} share={progress} lit={progress >= 1} sunward={-34} />
</MiniFrame>
