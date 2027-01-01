<script lang="ts">
  import { untrack } from "svelte";
  import { mix } from "../../art/colour";
  import type { FlowerId } from "../../../../life/domain/types";
  import { SPECIES, type Part } from "./species";

  interface Props {
    type: FlowerId;
    color: string;
    /** How tall it stands once it is open, 0 to 1. */
    growth: number;
    /** How much of the habit is done, 0 to 1. */
    share: number;
    isOpen: boolean;
    delay: number;
  }
  /**
   * A habit in the moss, on 0,0: a young mushroom of its species, a little taller with every step; done, it is full-grown,
   * leans towards the habit's colour, and glows with it in the dark.
   */
  let { type, color, growth, share, isOpen, delay }: Props = $props();
  const id = $props.id();

  const kind = $derived(SPECIES[type]);
  const tinted = (own: string) => mix(own, color, kind.tint);
  /** Natural colours that go to sleep with the wood; the habit's own light keeps the grown one a little awake. */
  const dusk = (own: string, deep: number) => `color-mix(in srgb, ${own}, #0c1a24 calc(var(--n) * ${deep}%))`;

  /** Spores that leave the cap at the tap: where they go, in how many ms. */
  const SPORES = [
    [-30, -20, 640], [-18, -34, 560], [-4, -40, 680], [12, -36, 600], [27, -23, 660], [36, -6, 580], [-38, -4, 600], [4, -24, 520],
  ] as const;
  /** No two neighbours have the same leaf at their foot. */
  const LEAVES: Readonly<Record<FlowerId, string | undefined>> = {
    daisy: "translate(6 2) rotate(-9 20 6)",
    tulip: undefined,
    cosmos: "scale(-1 1) translate(4 1)",
    pansy: "translate(4 1)",
    bell: undefined,
    poppy: "scale(-1 1) translate(8 2) rotate(-14 20 6)",
    spire: "translate(-2 2) scale(.9)",
  };
  /** How often it was tapped: what a page opens with simply stands there, only a change moves. */
  let turns = $state(0);
  let was: boolean | undefined;
  $effect.pre(() => {
    if (was !== undefined && was !== isOpen) turns = untrack(() => turns) + 1;
    was = isOpen;
  });
</script>

{#snippet drawing(parts: readonly Part[], look: "g" | "y")}
  {@const paint = { cap: `url(#${id}-${look}cap)`, stem: `url(#${id}-${look}stem)`, under: `url(#${id}-${look}under)`, crown: `var(--${look}crown)`, pale: `var(--${look}pale)`, dark: "#2a1a12", shine: "#fffbe8" }}
  {#each parts as { d, fill, line, width, opacity }, i (i)}
    <path {d} fill={fill ? paint[fill] : "none"} stroke={line ? paint[line] : undefined} stroke-width={width} stroke-linecap={line ? "round" : undefined} {opacity} />
  {/each}
{/snippet}

{#snippet paints(look: "g" | "y", tone: (own: string) => string, deep: number)}
  <radialGradient id="{id}-{look}cap" cx=".48" cy=".08" r=".98">
    <stop stop-color={dusk(tone(kind.cap[0]), deep * 0.7)} /><stop offset=".45" stop-color={dusk(tone(kind.cap[1]), deep)} /><stop offset="1" stop-color={dusk(tone(kind.cap[2]), deep)} />
  </radialGradient>
  <linearGradient id="{id}-{look}stem"><stop stop-color={dusk(mix(kind.stem[0], kind.stem[1], 0.5), deep)} /><stop offset=".36" stop-color={dusk(kind.stem[0], deep)} /><stop offset="1" stop-color={dusk(kind.stem[1], deep)} /></linearGradient>
  <linearGradient id="{id}-{look}under" x2="0" y2="1"><stop stop-color={dusk(mix(kind.under, "#3a2416", 0.5), deep)} /><stop offset="1" stop-color={look === "g" ? `color-mix(in srgb, ${dusk(kind.under, deep)}, ${mix(color, "#ffffff", 0.25)} calc(var(--n) * 62%))` : dusk(kind.under, deep)} /></linearGradient>
{/snippet}

<g
  class={["fm", { lit: isOpen }]}
  style:--g={growth}
  style:--y={0.86 + 0.26 * share}
  style:--d="{delay}s"
  style:--gcrown={dusk(tinted(kind.crown), 34)}
  style:--gpale={dusk("#fbf5e2", 34)}
  style:--ycrown={dusk(kind.crown, 58)}
  style:--ypale={dusk("#efe8d2", 58)}
>
  <defs>
    {#if isOpen}{@render paints("g", tinted, 34)}{:else}{@render paints("y", (own) => mix(own, "#8a8468", 0.2), 58)}{/if}
    <radialGradient id="{id}-halo"><stop stop-color={color} stop-opacity=".62" /><stop offset=".45" stop-color={color} stop-opacity=".2" /><stop offset="1" stop-color={color} stop-opacity="0" /></radialGradient>
  </defs>
  <g class="fm-glow around">
    <circle cy={kind.top * growth + 8} r="74" fill="url(#{id}-halo)" class="fm-halo" />
    <ellipse cy="5" rx="62" ry="13" fill="url(#{id}-halo)" />
  </g>
  <ellipse class="fm-shadow" cx="3" cy="5" rx="30" ry="5.5" />
  {#if isOpen}
    <g class={["fm-grown", { moved: turns }]}>{@render drawing(kind.grown, "g")}</g>
  {:else}
    <g class={["fm-young", { moved: turns }]}>{@render drawing(kind.young, "y")}</g>
  {/if}
  <!-- The moss it came out of, a leaf of last autumn, two blades -->
  <path d="M-25 9Q-25 3 -20 3Q-18 -2 -13 0Q-10 -5 -5 -1Q-1 -4 3 0Q8 -4 12 0Q17 -2 19 3Q25 3 26 9Z" fill="var(--g2)" />
  <path d="M-20 4Q-17 -.5 -13 1.500M-9 -1Q-6 -3.500 -3.500 0M7 -.5Q10 -2.500 13 1M16 2Q19 2 20.500 5" fill="none" stroke="var(--g1)" stroke-width="1.600" stroke-linecap="round" opacity=".8" />
  {#if LEAVES[type]}
    <g transform={LEAVES[type]}>
      <path class="fm-leaf" d="M10 8Q12 2 17 3Q19 -1 24 1Q29 -1 31 3Q35 3 37 6Q31 8 28 10Q24 9 20 11Q16 9 10 8Z" />
      <path d="M8 8.500Q21 5 35 6M19 7L22 3.500M25 6.300L28 3M21 7L24 9.500" stroke="#3a2416" stroke-width=".8" fill="none" opacity=".5" />
    </g>
  {/if}
  <path d="M-19 8Q-20 -3 -26 -9M-15 8Q-14 -5 -10 -12" stroke="var(--g1)" stroke-width="1.700" stroke-linecap="round" fill="none" />
  {#key turns}
    {#if turns && isOpen}
      <g class="around" fill={mix(color, "#fff8e0", 0.5)}>
        {#each SPORES as [x, y, ms] (x)}<circle class="fm-burst" cy={kind.top * growth} r="1.8" style="--x:{x}px;--up:{y}px;animation-duration:{ms}ms" />{/each}
      </g>
    {/if}
  {/key}
</g>

<style>
  .fm {
    animation: fm-in 0.5s ease-out var(--d) backwards;
  }
  .fm-shadow {
    fill: #06100c;
    opacity: 0.34;
  }
  .fm-leaf {
    fill: color-mix(in srgb, #b5793a, #0c1a24 calc(var(--n) * 62%));
  }
  .fm-young {
    transform: scale(var(--y));
    transition: transform 0.3s ease-out;
  }
  .fm-grown {
    transform: scale(var(--g));
    transition: transform 0.3s ease-out;
  }
  .fm-grown.moved {
    animation: fm-up 0.35s cubic-bezier(0.16, 0.84, 0.3, 1);
  }
  .fm-young.moved {
    animation: fm-down 0.26s ease-out;
  }
  .fm-glow {
    opacity: 0;
    transition: opacity 0.35s ease-out;
  }
  .lit .fm-glow {
    opacity: calc(0.55 + var(--n) * 0.45);
  }
  .fm-halo {
    opacity: calc(var(--n) * 0.9);
  }
  .fm-burst {
    opacity: 0;
    animation: fm-puff 0.6s ease-out;
  }
  :global(.spot:hover) .fm.lit .fm-grown {
    transform: scale(calc(var(--g) * 1.04));
  }
  :global(.spot:hover) .fm:not(.lit) .fm-young {
    transform: scale(calc(var(--y) * 1.06));
  }
  @keyframes fm-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @keyframes fm-up {
    from {
      transform: scale(calc(var(--g) * 0.4));
    }
  }
  @keyframes fm-down {
    from {
      transform: scale(calc(var(--y) * 1.9));
    }
  }
  @keyframes fm-puff {
    0% {
      opacity: 0;
      transform: translate(calc(var(--x) * 0.5), 14px) scale(0.6);
    }
    24% {
      opacity: 0.9;
    }
    100% {
      opacity: 0;
      transform: translate(var(--x), var(--up));
    }
  }
</style>
