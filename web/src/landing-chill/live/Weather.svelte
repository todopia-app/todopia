<!-- The same picture under any sky: the scene takes the weather as the app gives it, here from five buttons. -->
<script lang="ts">
  import { FAIR, weatherIn } from "../../lib/features/life/art/weather";
  import { useLook } from "../../lib/features/life/look.svelte";
  import { usePlanner } from "../../lib/life/planner.svelte";
  import type { Sky } from "../../lib/weather";

  let { label, skies }: { label: string; skies: Record<string, string> } = $props();
  const planner = usePlanner();
  const look = useLook();
  let sky = $state<Sky>("rain");
  let seen = $state(false);
  /** It comes when somebody is there to see it come. */
  const wait = (node: Element) => {
    const watch = new IntersectionObserver(([entry]) => entry!.isIntersecting && ((seen = true), watch.disconnect()), { threshold: 0.4 });
    watch.observe(node);
    return () => watch.disconnect();
  };
</script>

<section class="hero" {@attach wait}>
  {#if look.Scene}<look.Scene habits={planner.s.habits} time={11} weather={seen ? weatherIn(sky) : FAIR} />{/if}
</section>
<div class="skies" role="group" aria-label={label}>
  {#each Object.entries(skies) as [id, name] (id)}
    <button type="button" aria-pressed={sky === id} onclick={() => (sky = id as Sky)}>{name}</button>
  {/each}
</div>

<style>
  .skies {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-top: 18px;
  }
  .skies button {
    min-height: 48px;
    padding: 0 22px;
    border-radius: 999px;
    font-size: 16px;
    font-weight: 600;
    color: #fdf8f0;
    background: rgb(255 255 255 / 0.14);
    transition: background-color 0.18s;
  }
  .skies button[aria-pressed="true"] {
    color: #22384a;
    background: #fffdfa;
  }
</style>
