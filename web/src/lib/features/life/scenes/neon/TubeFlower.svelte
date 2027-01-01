<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { gas, neckOf, TUBE_BUD, TUBE_FLOWERS, TUBE_LEAVES, TUBE_STEM } from "./tubes";

  interface Props {
    type: FlowerId;
    color: string;
    /** How tall it stands once it is lit, 0 to 1. */
    growth: number;
    /** How much of the habit is done, 0 to 1. */
    share: number;
    isLit: boolean;
    delay: number;
  }
  /**
   * A flower bent from glass tube, on a foot of its own at 0,0. Dark glass until its habit is done, the stem lit as far as
   * the habit has come; then the whole of it is switched on: it flickers once and stays.
   */
  let { type, color, growth, share, isLit, delay }: Props = $props();

  const colour = $derived(gas(color));
  const shape = $derived(TUBE_FLOWERS[type]);
  /** Dark flowers stand low, and a little higher with every step. */
  const rise = $derived(isLit ? growth : 0.6 + 0.12 * share);
</script>

{#snippet lit(d: string, tube: string, width: number)}
  <path {d} stroke={tube} stroke-width={width * 5.4} opacity=".13" />
  <path {d} stroke={tube} stroke-width={width * 2.6} opacity=".34" />
  <path {d} stroke="color-mix(in srgb, {tube}, #fff 52%)" stroke-width={width} />
{/snippet}

<g style:--d="{delay}s">
  {#if isLit}
    <g class="light around">
      <ellipse cy="4" rx="58" ry="12" fill={colour} opacity=".12" />
      <ellipse cy="4" rx="34" ry="7" fill={colour} opacity=".26" />
      <g transform="translate(0 6) scale(1 -.3)" fill="none" stroke={colour} stroke-width="6" stroke-linecap="round" opacity=".3">
        <path d={TUBE_STEM} />
        <path transform="translate(0 -90)" d={shape.petals} />
      </g>
    </g>
  {/if}
  <ellipse cy="3" rx="13" ry="4.4" fill="#0b0718" stroke={colour} stroke-opacity={isLit ? 0.9 : 0.6} stroke-width="1.4" />
  <g class="rise" style:--g={rise} fill="none" stroke-linecap="round" stroke-linejoin="round">
    {#if isLit}
      <g class="light">
        {@render lit(TUBE_STEM, "#3dffa2", 2.8)}
        {@render lit(TUBE_LEAVES, "#3dffa2", 2.2)}
        <g transform="translate(0 -92)">
          {@render lit(neckOf(shape), "#3dffa2", 2.8)}
          <path d={shape.petals} stroke={colour} stroke-width="30" opacity=".06" />
          <path d={shape.petals} fill={colour} fill-opacity=".14" />
          {@render lit(shape.petals, colour, 3)}
          <path d={shape.heart} stroke="#fff3b0" stroke-width="7" opacity=".3" />
          <path d={shape.heart} stroke="#fffbe0" stroke-width="2.6" />
        </g>
      </g>
    {:else}
      <g class="glass" stroke="color-mix(in srgb, {colour} 62%, #2a2350)" stroke-width="3">
        <path d={TUBE_STEM} />
        <path d={TUBE_LEAVES} />
        <path transform="translate(0 -84) scale(1.35)" d={TUBE_BUD} fill="#0b0718" fill-opacity=".55" />
      </g>
      {#if share}
        <g stroke-dasharray="{share} 2">
          <path d={TUBE_STEM} pathLength="1" stroke={colour} stroke-width="9" opacity=".22" />
          <path d={TUBE_STEM} pathLength="1" stroke="color-mix(in srgb, {colour}, #fff 40%)" stroke-width="3" />
        </g>
      {/if}
    {/if}
  </g>
</g>

<style>
  .rise {
    transform: scale(var(--g));
    transition: transform 0.9s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .glass {
    transition: opacity 0.2s;
  }
  :global(.spot:hover) .glass {
    opacity: 0.7;
  }
  .light {
    animation: switch-on 0.9s linear var(--d) backwards;
  }
  @keyframes switch-on {
    0% {
      opacity: 0;
    }
    12%,
    18% {
      opacity: 0.9;
    }
    19%,
    34% {
      opacity: 0.12;
    }
    35%,
    44% {
      opacity: 0.8;
    }
    45%,
    58% {
      opacity: 0.25;
    }
    60%,
    100% {
      opacity: 1;
    }
  }
</style>
