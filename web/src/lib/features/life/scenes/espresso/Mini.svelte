<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Drink from "./Drink.svelte";
  import Paints from "./Paints.svelte";
  import { DRINKS, VESSELS } from "./vessels";

  let { type, color, progress = 1, size }: MiniProps = $props();
  const id = $props.id();
</script>

<MiniFrame box={VESSELS[DRINKS[type]].box} {size}>
  <Paints {id} />
  <Drink {id} {type} {color} {progress} />
</MiniFrame>
