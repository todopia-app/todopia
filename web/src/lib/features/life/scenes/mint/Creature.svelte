<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { mix } from "../../art/colour";
  import { ANEMONE, BRANCHES, lip, PLUMES, POLYPS, SEA_FAN } from "./creatures";

  interface Props {
    type: FlowerId;
    color: string;
    /** How big it is once it is done, 0 to 1. */
    growth: number;
    /** How much of the habit is done, 0 to 1. */
    share: number;
    isOpen: boolean;
    delay: number;
  }
  /**
   * A habit as a living thing of the reef on 0,0: pale as the sand and closed until it is done, then open, in the habit's
   * colour, and softly lit from inside.
   */
  let { type, color, growth, share, isOpen, delay }: Props = $props();
  const id = $props.id();

  /** By day as it is, bluer and darker at night; what is alive keeps its light. */
  const dim = (of: string, by: number) => `color-mix(in srgb, ${of}, #134a68 calc(var(--n) * ${by}%))`;
  const [SHELL, SHELL_LIGHT, SHELL_DEEP] = [dim("#e6d3b8", 46), dim("#fbf1de", 40), dim("#b99f86", 50)];
  const [pale, paleDeep] = $derived([dim(mix(color, "#e8ddc9", 0.8), 46), dim(mix(color, "#b7ab98", 0.78), 48)]);
  const [live, soft, light, deep] = $derived([dim(color, 12), dim(mix(color, "#ffffff", 0.3), 10), dim(mix(color, "#ffffff", 0.52), 6), dim(mix(color, "#143a5a", 0.36), 16)]);
</script>

{#snippet worm(x: number, high: number, scale: number, turn: number)}
  <g transform="translate({x} 2) rotate({turn})">
    <path d="M-4.500 0C-5.500 {-high * 0.4} -4 {-high * 0.7} -5 {-high}H5C4.500 {-high * 0.6} 5.500 {-high * 0.4} 4.500 0Z" fill={SHELL} /><path d="M1 0C2 {-high * 0.4} 1 {-high * 0.7} 1.500 {-high}H5C4.500 {-high * 0.6} 5.500 {-high * 0.4} 4.500 0Z" fill={SHELL_DEEP} opacity=".6" />
    <g transform="translate(0 {-high}) scale({scale})">
      <g class="mi-out" style:--shut=".26">
        <g class="mi-tide">
          <path d={PLUMES.behind} fill={paleDeep} /><path d={PLUMES.before} fill={pale} />
          <g class="mi-live"><path d={PLUMES.behind} fill={soft} /><path d={PLUMES.before} fill={live} /><path d={PLUMES.bands} fill="none" stroke={light} stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round" /></g>
        </g>
      </g>
    </g>
    <ellipse cy={-high} rx="5.600" ry="2.200" fill={SHELL_LIGHT} />
  </g>
{/snippet}

<g class={["mi-creature", isOpen && "mi-open"]} style:--late="{(delay * 0.4).toFixed(2)}s" style:--big={0.86 + growth * 0.12 + share * 0.06}>
  <defs>
    <radialGradient id="{id}-aura"><stop stop-color={mix(color, "#ffffff", 0.45)} stop-opacity=".8" /><stop offset=".5" stop-color={color} stop-opacity=".28" /><stop offset="1" stop-color={color} stop-opacity="0" /></radialGradient>
    <radialGradient id="{id}-pearl" cx=".36" cy=".3" r=".8"><stop stop-color="#fff" /><stop offset=".45" stop-color={mix(color, "#ffffff", 0.62)} /><stop offset="1" stop-color={color} /></radialGradient>
    <linearGradient id="{id}-dome" x1=".2" x2=".8" y2="1"><stop stop-color={light} /><stop offset=".45" stop-color={live} /><stop offset="1" stop-color={deep} /></linearGradient>
  </defs>
  <circle class="mi-aura around" cy="-34" r="60" fill="url(#{id}-aura)" />
  <ellipse cx="4" cy="2" rx="33" ry="4.600" fill="#2a6a70" opacity=".24" />

  <g class="mi-size" style:--wide={type === "daisy" || type === "bell" ? 1.08 : 1}>
    {#if type === "daisy"}
      <!-- A giant clam -->
      <g class="mi-lid">
        <path d="M-35 -17{lip(-17, 5, 35, -15)}C33 -2 16 2 0 2S-33 -2 -35 -17Z" fill={SHELL_LIGHT} /><path d="M-32 -15C-22 -33 22 -33 32 -15C24 -4 14 0 0 0S-24 -4 -32 -15Z" fill={SHELL_DEEP} />
      </g>
      <g class="mi-out" style:--shut=".06" style:transform-origin="0 -14px">
        <path d="M-35 -17{lip(-18, 5.5, 34, -17)}C34 -4 -34 -4 -35 -17Z" fill="url(#{id}-dome)" />
        <path d="M-34 -18{lip(-18, 5.5, 34, -17)}" fill="none" stroke={light} stroke-width="3" stroke-linecap="round" />
        <path d="M-17 -22C-9 -28 9 -28 17 -22C9 -18 -9 -18 -17 -22Z" fill={deep} />
        <path d="M-24 -24h.1M-15 -29h.1M-5 -31h.1M6 -31h.1M16 -28h.1M25 -23h.1M-22 -17h.1M23 -17h.1" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".8" />
        <path d="M-35 -17{lip(-17, 5, 35, 2)}C30 -2 -30 -2 -35 -17Z" fill={live} /><path d="M-35 -17{lip(-17, 5, 35, 2)}" fill="none" stroke={light} stroke-width="2.600" stroke-linecap="round" />
      </g>
      <g class="mi-jaw">
        <path d="M-36 -17{lip(-17, -5.5, 36, 3)}C35 -1 18 5 0 5S-35 -1 -36 -17Z" fill={SHELL} />
        <path d="M-36 -17C-32 -11 -28 -10 -24 -14C-20 -4 -11 2 -4 5C-21 4 -34 -2 -36 -17ZM-12 -14C-8 -19 -4 -18 0 -14C1 -7 1 -1 0 5C-5 0 -9 -6 -12 -14ZM12 -14C16 -19 20 -19 24 -16C19 -5 12 1 5 5C9 -2 11 -8 12 -14Z" fill={SHELL_LIGHT} />
        <path d="M-32 -7C-21 -1 -9 1 0 1S21 -1 32 -7" fill="none" stroke={SHELL_DEEP} stroke-width="1.300" opacity=".4" />
      </g>
    {:else if type === "tulip"}
      <!-- A brain coral -->
      <path d="M-33 3C-36 -22 -22 -40 0 -40S36 -22 33 3Z" fill={pale} /><path d="M12 -38C28 -32 35 -16 33 3H10C22 -6 24 -26 12 -38Z" fill={paleDeep} opacity=".5" />
      <path class="mi-live" d="M-33 3C-36 -22 -22 -40 0 -40S36 -22 33 3Z" fill="url(#{id}-dome)" />
      {#snippet folds()}
        <path d="M-27 -1C-29 -12 -22 -17 -18 -12S-22 -3 -16 -2S-13 -14 -15 -20S-22 -24 -17 -29S-5 -34 -6 -28S-13 -22 -8 -17S-4 -4 -9 -2M1 -35C8 -37 13 -33 10 -29S0 -27 1 -21S9 -20 8 -14S-1 -12 0 -6S6 -1 9 -3S12 -10 16 -9S15 -1 20 0M17 -29C23 -26 24 -21 20 -20S13 -23 13 -18S21 -15 24 -14S28 -5 26 -1" fill="none" stroke-linecap="round" stroke-width="3.200" />
      {/snippet}
      <g stroke={paleDeep} opacity=".75">{@render folds()}</g>
      <g class="mi-live mi-breathe" stroke={light}>{@render folds()}</g>
    {:else if type === "cosmos"}
      <!-- A branching coral -->
      <g fill="none" stroke-linecap="round">
        {#each BRANCHES.branches as { d, width }, i (i)}<path {d} stroke-width={width} stroke={i ? pale : paleDeep} />{/each}
        <g class="mi-live">{#each BRANCHES.branches as { d, width }, i (i)}<path {d} stroke-width={width} stroke={[deep, live, live, light][i]} />{/each}</g>
        <g stroke={light} stroke-width="2.400">{#each POLYPS as { x, y, d }, i (i)}<path class="mi-out" style:--shut="0" style:--turn="{i * 14}ms" style:transform-origin="{x}px {y}px" {d} />{/each}</g>
      </g>
      <path d="M-15 4C-14 -5 -6 -7 0 -7S14 -4 15 4Z" fill={SHELL_DEEP} />
    {:else if type === "pansy"}
      <!-- An anemone; its fish comes home -->
      <path d="M-20 4C-21 -4 -17 -10 -17 -15H17C17 -10 21 -4 20 4Z" fill={paleDeep} /><path d="M-20 4C-21 -4 -17 -10 -17 -15H-6C-9 -8 -10 -2 -8 4Z" fill={pale} />
      <path class="mi-live" d="M-20 4C-21 -4 -17 -10 -17 -15H17C17 -10 21 -4 20 4Z" fill={deep} />
      <g transform="translate(0 -14)" fill="none" stroke-linecap="round">
        {#snippet bunch(part: typeof ANEMONE.behind, dull: string, bright: string, tips: string)}
          <path d={part.arms} stroke={dull} stroke-width="5.600" />
          <g class="mi-live"><path d={part.arms} stroke={bright} stroke-width="5.600" /><path d={part.tips} fill={tips} /></g>
        {/snippet}
        <g class="mi-out" style:--shut=".3"><g class="mi-tide">{@render bunch(ANEMONE.behind, paleDeep, deep, live)}</g></g>
        <g class="mi-fishlet">
          <path d="M-13 0C-8 -8 4 -9 11 -3L19 -8C21 -3 21 3 19 7L11 3C4 8 -8 8 -13 0Z" fill={dim("#ff8a3d", 26)} /><path d="M-6 -5.500C-3 -3 -3 3 -6 5.500L-2 6.500C1 3 1 -3 -2 -6.500ZM6 -5.800C8 -3 8 3 6 5.500L9 4C10 1 10 -2 9 -4.500Z" fill={dim("#ffffff", 26)} /><circle cx="-8.500" cy="-1.500" r="1.300" fill="#1c2730" />
        </g>
        <g class="mi-out" style:--shut=".3" style:--turn="50ms"><g class="mi-tide mi-late">{@render bunch(ANEMONE.before, pale, live, light)}</g></g>
      </g>
    {:else if type === "bell"}
      <!-- A scallop and its pearl -->
      <g class="mi-scallop">
        <path d="M0 -8C-9 -10 -26 -24 -33 -37C-34 -44 -27 -47 -23 -44C-23 -52 -14 -56 -10 -51C-7 -58 7 -58 10 -51C14 -56 23 -52 23 -44C27 -47 34 -44 33 -37C26 -24 9 -10 0 -8Z" fill={SHELL} />
        <path class="mi-live" d="M0 -10C-9 -12 -24 -25 -30 -36C-30 -41 -26 -43 -22 -40C-22 -48 -14 -51 -10 -46C-6 -53 6 -53 10 -46C14 -51 22 -48 22 -40C26 -43 30 -41 30 -36C24 -25 9 -12 0 -10Z" fill="url(#{id}-dome)" opacity=".9" />
        <path d="M-2 -12L-24 -40M-1 -12L-11 -48M0 -12V-51M1 -12L11 -48M2 -12L24 -40" fill="none" stroke={SHELL_LIGHT} stroke-width="2.400" stroke-linecap="round" opacity=".85" />
      </g>
      <path class="mi-live" d="M-33 -14C-22 -20 22 -20 33 -14C26 -6 -26 -6 -33 -14Z" fill={SHELL_DEEP} />
      <g class="mi-out" style:--shut="0" style:--turn="70ms" style:transform-origin="0 -14px"><circle cy="-20" r="9.500" fill="url(#{id}-pearl)" /><path d="M-5 -23q1 -3.500 4.500 -4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" /></g>
      <path d="M-34 -15C-29 -9 -25 -14 -20 -10C-15 -6 -11 -12 -6 -8C-2 -5 2 -5 6 -8C11 -12 15 -6 20 -10C25 -14 29 -9 34 -15C31 -2 16 4 0 4S-31 -2 -34 -15Z" fill={SHELL} />
      <path d="M-34 -15C-29 -9 -25 -14 -20 -10L-9 2C-22 0 -32 -5 -34 -15ZM-6 -8C-2 -5 2 -5 6 -8L3 4H-3Z" fill={SHELL_LIGHT} />
    {:else if type === "poppy"}
      <!-- A sea fan -->
      <g class="mi-unfold" fill="none" stroke-linecap="round"><g class="mi-tide">
        {#snippet veins()}<path d={SEA_FAN.net} stroke-width="1.300" /><path d={SEA_FAN.fine} stroke-width="1.900" /><path d={SEA_FAN.thick} stroke-width="3.200" /><path d={SEA_FAN.stem} stroke-width="6" />{/snippet}
        <path d={SEA_FAN.outline} fill={pale} fill-opacity=".5" /><g stroke={paleDeep}>{@render veins()}</g>
        <g class="mi-live"><path d={SEA_FAN.outline} fill={soft} fill-opacity=".6" /><g stroke={live}>{@render veins()}</g></g>
      </g></g>
      <path d="M-14 4C-13 -4 -6 -6 0 -6S13 -3 14 4Z" fill={SHELL_DEEP} /><path d="M-14 4C-13 -4 -6 -6 0 -6C-4 -4 -5 0 -5 4Z" fill={SHELL} />
    {:else}
      <!-- Feather duster worms -->
      {@render worm(-14, 34, 0.86, -7)}
      {@render worm(15, 28, 0.8, 9)}
      {@render worm(1, 50, 1.02, 0)}
      <path d="M-24 4C-22 -5 -12 -7 0 -6S22 -5 25 4Z" fill={SHELL_DEEP} /><path d="M-24 4C-22 -5 -12 -7 -2 -6C-8 -3 -10 0 -10 4Z" fill={SHELL} />
    {/if}
  </g>
</g>

<style>
  .mi-creature {
    animation: mi-up 0.42s cubic-bezier(0.2, 0.8, 0.3, 1) var(--late) backwards;
  }
  .mi-size {
    transform: scale(calc(var(--big) * var(--wide)));
    transition: transform 0.36s cubic-bezier(0.2, 0.8, 0.3, 1);
  }
  .mi-aura {
    opacity: 0;
    transition: opacity 0.38s ease-out;
  }
  .mi-open .mi-aura {
    opacity: calc(0.6 + var(--n) * 0.3);
  }
  /* What is alive in it lies over its pale shape. */
  .mi-live {
    opacity: 0;
    transition: opacity 0.24s ease-out;
  }
  .mi-open .mi-live {
    opacity: 1;
  }
  .mi-out {
    transform: scale(var(--shut));
    transition: transform 0.32s cubic-bezier(0.25, 1.35, 0.5, 1) var(--turn, 0ms);
  }
  .mi-open .mi-out {
    transform: none;
  }
  .mi-lid {
    transform-origin: 0 -10px;
    transform: translateY(5px) scaleY(0.72);
    transition: transform 0.34s cubic-bezier(0.25, 1.3, 0.5, 1);
  }
  .mi-open .mi-lid {
    transform: translateY(-6px) scaleY(1);
  }
  .mi-jaw {
    transform-origin: 0 4px;
    transition: transform 0.34s cubic-bezier(0.25, 1.3, 0.5, 1);
  }
  .mi-open .mi-jaw {
    transform: scaleY(0.88);
  }
  .mi-scallop {
    transform-origin: 0 -10px;
    transform: translateY(5px) scaleY(0.42);
    transition: transform 0.34s cubic-bezier(0.25, 1.3, 0.5, 1);
  }
  .mi-open .mi-scallop {
    transform: none;
  }
  .mi-unfold {
    transform: scale(0.56, 0.86);
    transition: transform 0.36s cubic-bezier(0.25, 1.25, 0.5, 1);
  }
  .mi-open .mi-unfold {
    transform: none;
  }
  .mi-fishlet {
    transform: translate(16px, 2px) rotate(0deg) scale(0);
    transition: transform 0.36s cubic-bezier(0.2, 0.9, 0.3, 1) 40ms;
  }
  .mi-open .mi-fishlet {
    transform: translate(-5px, -33px) rotate(-10deg) scale(1.08);
  }
  .mi-tide {
    animation: mi-tide 5.3s ease-in-out calc(var(--late) * -9) infinite alternate;
  }
  .mi-tide.mi-late {
    animation-duration: 4.3s;
    animation-direction: alternate-reverse;
  }
  .mi-breathe {
    animation: mi-breathe 4.7s ease-in-out calc(var(--late) * -9) infinite alternate;
  }
  @keyframes mi-up {
    from {
      transform: scale(0.7);
      opacity: 0;
    }
  }
  @keyframes mi-tide {
    from {
      transform: rotate(-3deg) skewX(-2deg);
    }
    to {
      transform: rotate(3.4deg) skewX(3deg);
    }
  }
  @keyframes mi-breathe {
    from {
      opacity: 0.72;
    }
    to {
      opacity: 1;
    }
  }
  :global([data-resting]) :is(.mi-tide, .mi-breathe) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .mi-creature,
    .mi-tide,
    .mi-breathe {
      animation: none;
    }
    .mi-size,
    .mi-aura,
    .mi-live,
    .mi-out,
    .mi-lid,
    .mi-jaw,
    .mi-scallop,
    .mi-unfold,
    .mi-fishlet {
      transition: none;
    }
  }
</style>
