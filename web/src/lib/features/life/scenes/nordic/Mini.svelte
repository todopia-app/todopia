<script lang="ts">
  import MiniFrame from "../../art/MiniFrame.svelte";
  import type { MiniProps } from "../../look.svelte";
  import Building from "./Building.svelte";
  import { KINDS } from "./buildings";

  let { type, color, progress = 1, size }: MiniProps = $props();
  /** Tall things get as much of the card as wide ones; what does not stand in the water stands a little higher. */
  const box = $derived({ church: "-46 -115 92 130", lighthouse: "-38 -104 84 119", boat: "-46 -113 92 124", rorbu: "-45 -112 90 124", boathouse: "-45 -111 90 124" }[KINDS[type] as string] ?? "-45 -109 90 124");
</script>

<!-- The clear light of the morning -->
<MiniFrame {box} {size} style="--n:.12;--s2:#e8eff3;--cap:#ffffff;--a2:#93abbb;--a3:#5f7b8f;--r1:#929fa9;--r2:#65737e;--roof:#36414b;--trim:#ffffff;--red:#cb433a">
  <Building {type} {color} awake={progress >= 1} />
</MiniFrame>
