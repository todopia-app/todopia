<script lang="ts">
  import Flag from "@lucide/svelte/icons/flag";
  import Footprints from "@lucide/svelte/icons/footprints";
  import Heart from "@lucide/svelte/icons/heart";
  import House from "@lucide/svelte/icons/house";
  import Leaf from "@lucide/svelte/icons/leaf";
  import Music from "@lucide/svelte/icons/music";
  import PiggyBank from "@lucide/svelte/icons/piggy-bank";
  import Rocket from "@lucide/svelte/icons/rocket";

  /** A goal's sign: its life area's, a flag without one (ADR 0100); the same as on the goals' page (`life/domain/goals`). */
  let { area, size }: { area: string; size: number } = $props();

  const ICONS: Record<string, typeof Flag> = { body: Footprints, mind: Leaf, work: Rocket, money: PiggyBank, home: House, social: Heart, growth: Music };
  const Sign = $derived(ICONS[area] ?? Flag);
</script>

<Sign {size} strokeWidth={1.7} />
