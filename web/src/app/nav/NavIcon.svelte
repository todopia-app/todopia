<script lang="ts">
  import { NAV_ICONS, type NavDrawing, type NavIconName } from "./icons";

  let { name, size = 22 }: { name: NavIconName; size?: number } = $props();
  const drawing: NavDrawing = $derived(NAV_ICONS[name]);
</script>

<svg class={{ bare: !drawing.body }} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  {#if drawing.body}<path class="body" d={drawing.body} />{/if}
  {#if drawing.line}<path d={drawing.line} />{/if}
  {#if drawing.cut}<path class="cut" d={drawing.cut} />{/if}
  {#if drawing.hole}<path class="hole" d={drawing.hole} />{/if}
</svg>

<style>
  /* Solid shapes in one colour; what is cut out of them shows the ground, which a lit place sets (`--cut`). */
  svg {
    display: block;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .bare {
    stroke-width: 2.6;
  }
  .body {
    fill: currentColor;
    stroke: none;
  }
  .cut {
    stroke: var(--cut, var(--card));
    stroke-width: 1.9;
  }
  .hole {
    fill: var(--cut, var(--card));
    stroke: none;
  }
</style>
