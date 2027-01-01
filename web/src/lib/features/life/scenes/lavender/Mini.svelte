<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Bloom from "./Bloom.svelte";

  let { type, color, progress = 1, size }: MiniProps = $props();
</script>

<MiniFrame box="-53 -128 106 131" {size} style="--n:0">
  <Bloom {type} {color} {progress} />
</MiniFrame>
