<script lang="ts">
  import type { Hue } from "../model/list";

  // A goal's progress as a ring in its hue (goals spec §6.1, §6.6): the sidebar's rows and the top bar's pill. Decorative
  // (the numbers beside it say the same); `progress` is 0..1, drawn from the top.
  let { progress, color, size }: { progress: number; color: Hue; size: number } = $props();

  const stroke = $derived(Math.max(2, Math.round(size / 6)));
  const r = $derived((size - stroke) / 2);
  const c = $derived(2 * Math.PI * r);
</script>

<svg class="goal-ring" width={size} height={size} viewBox="0 0 {size} {size}" aria-hidden="true" data-progress={progress}>
  <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="color-mix(in oklab, var(--pop-{color}-ink) 28%, transparent)" stroke-width={stroke} />
  <!-- No arc at 0: a round cap would draw a lone dot. -->
  {#if progress > 0}
    <circle
      cx={size / 2}
      cy={size / 2}
      r={r}
      fill="none"
      stroke="var(--pop-{color}-ink)"
      stroke-width={stroke}
      stroke-linecap="round"
      stroke-dasharray="{c * progress} {c}"
      transform="rotate(-90 {size / 2} {size / 2})"
    />
  {/if}
</svg>

<style>
  .goal-ring {
    flex: none;
  }
</style>
