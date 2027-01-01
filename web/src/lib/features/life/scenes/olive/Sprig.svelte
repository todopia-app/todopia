<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { mix } from "../../art/colour";
  import { KINDS } from "./sprigs";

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
   * A habit as a small olive on 0,0. Its fruit is tiny and green until it is done; then it swells and turns from bough to
   * bough into the habit's colour, with an evening light behind it.
   */
  let { type, color, growth, share, isOpen, delay }: Props = $props();
  const id = $props.id();

  const kind = $derived(KINDS[type]);
  const [light, deep] = $derived([mix(color, "#ffffff", 0.3), mix(color, "#24142c", 0.5)]);

  /** By day as it is, darker at night; the fruit keeps more of its light. */
  const dim = (of: string, by: number) => `color-mix(in srgb, ${of}, #141a14 calc(var(--n) * ${by}%))`;
  const [LEAF, LEAF_LIGHT, MASS, MASS_LIGHT, WOOD, WOOD_LIGHT] = [dim("#6d8052", 44), dim("#b3bf8d", 42), dim("#4b5b3c", 50), dim("#647749", 48), dim("#7a6650", 50), dim("#bba581", 46)];
  const [CLAY, CLAY_LIGHT, CLAY_DEEP, STONE, STONE_LIGHT, STONE_DEEP] = [dim("#bf7650", 48), dim("#dc9a70", 46), dim("#925437", 50), dim("#c9bda0", 50), dim("#ece2c6", 48), dim("#94886e", 50)];
  const glaze = $derived(dim(mix(color, "#fff6e2", 0.12), 34));
</script>

<g class={["ol-sprig", isOpen && "ol-ripe"]} style:--late="{(delay * 0.4).toFixed(2)}s" style:--big={0.82 + growth * 0.16 + share * 0.04}>
  <defs>
    <radialGradient id="{id}-olive" cx=".36" cy=".3" r=".78"><stop stop-color={light} /><stop offset=".42" stop-color={color} /><stop offset="1" stop-color={deep} /></radialGradient>
    <radialGradient id="{id}-warm"><stop stop-color="#ffe3a0" stop-opacity=".85" /><stop offset=".45" stop-color={mix("#ffd58a", color, 0.35)} stop-opacity=".34" /><stop offset="1" stop-color={color} stop-opacity="0" /></radialGradient>
  </defs>
  <circle class="ol-warm around" cy={kind.middle} r="62" fill="url(#{id}-warm)" />
  <ellipse cx="7" cy="2" rx="27" ry="4.4" fill="#1d1a10" opacity=".26" />

  {#if kind.stand === "amphora"}
    <path d="M-7 1H7L5 -4H-5Z" fill={CLAY_DEEP} />
    <path d="M-9 -46C-20 -46 -20 -34 -14 -30M9 -46C20 -46 20 -34 14 -30" fill="none" stroke={CLAY_DEEP} stroke-width="3.2" stroke-linecap="round" />
    <path d="M-5 -3C-12 -12 -17 -22 -16 -31C-15 -38 -7 -40 -6 -45V-50H6V-45C7 -40 15 -38 16 -31C17 -22 12 -12 5 -3Z" fill={CLAY} />
    <path d="M1 -3C8 -13 10 -24 8 -32C7 -38 3 -40 3 -45V-50H6V-45C7 -40 15 -38 16 -31C17 -22 12 -12 5 -3Z" fill={CLAY_DEEP} opacity=".6" />
    <path d="M-15.9 -32C-15 -29 -10 -27.500 0 -27.500S15 -29 15.900 -32L15.800 -24C13 -21.500 8 -20.500 0 -20.500S-13 -21.500 -15.800 -24Z" fill={glaze} />
    <path d="M-12 -33C-11 -37 -7 -38 -5 -42" fill="none" stroke={CLAY_LIGHT} stroke-width="2.4" stroke-linecap="round" /><path d="M-9 -53H9V-49H-9Z" fill={CLAY_LIGHT} />
  {:else if kind.stand === "stone"}
    <path d="M-29 3L-31 -12L-24 -20L-4 -23L16 -21L29 -14L31 2Q2 6 -29 3Z" fill={STONE} /><path d="M-24 -20L-4 -23L16 -21L29 -14L10 -13L-10 -14L-31 -12Z" fill={STONE_LIGHT} /><path d="M10 -13L29 -14L31 2Q20 5 8 4.500Z" fill={STONE_DEEP} opacity=".7" /><path d="M-16 -13L-13 -4L-17 3M-2 -8L4 -5" fill="none" stroke={STONE_DEEP} stroke-width="1.4" stroke-linecap="round" />
  {:else if kind.stand === "pot"}
    <path d="M-13 2L-18 -26H18L13 2Z" fill={CLAY} /><path d="M4 2L7 -26H18L13 2Z" fill={CLAY_DEEP} opacity=".6" /><path d="M-16.800 -19H16.800L15.800 -12H-15.800Z" fill={glaze} /><path d="M-21 -33H21V-25H-21Z" fill={CLAY_LIGHT} /><path d="M7 -33H21V-25H6Z" fill={CLAY_DEEP} opacity=".42" /><path d="M-18 -33Q0 -37 18 -33Z" fill="#4a3a2a" />
  {:else if kind.stand === "stake"}
    <path d="M7 4L8 -92L11 -94L12.500 4Z" fill={STONE_DEEP} /><path d="M7 4L8 -92L9.500 -93L9.500 4Z" fill={STONE} />
  {/if}

  <g class="ol-green" style:transform-origin="0 {kind.foot}px">
    <path d={kind.wood} fill={WOOD} /><path d={kind.woodLight} fill={WOOD_LIGHT} opacity=".75" />
    {#if kind.stand === "gnarled"}<path d="M1 -3C-5 -7 -5 -15 0 -20C5 -16 6 -8 1 -3Z" fill="#241c14" opacity=".75" /><path d="M-9 1C-7 -8 -8 -16 -5 -24M8 1C6 -8 9 -14 7 -24" fill="none" stroke="#241c14" stroke-width="1.2" stroke-linecap="round" opacity=".4" />{/if}
    {#if kind.stand === "stake"}<path d="M-5 -30L11.500 -34V-30L-5 -26ZM-1 -60L11.500 -64V-60L-1 -56Z" fill={glaze} />{/if}
    <g class="ol-air">
      {#if kind.mass}<path d={kind.mass} fill={MASS} /><path d={kind.massLight} fill={MASS_LIGHT} />{/if}
      {#each kind.boughs as { twig, leaves, light: lit, olives }, i (i)}
        <path d={twig} fill="none" stroke={WOOD} stroke-width="1.7" stroke-linecap="round" />
        <path d={leaves} fill={LEAF} /><path d={lit} fill={LEAF_LIGHT} />
        {#each olives as [x, y], k (k)}
          <g class="ol-fruit" style:--turn="{i * 32 + k * 18}ms" style:transform-origin="{x}px {y - 5}px">
            <ellipse cx={x} cy={y} rx="4.900" ry="6.300" fill="#a9b765" />
            <ellipse class="ol-skin" cx={x} cy={y} rx="5" ry="6.400" fill="url(#{id}-olive)" />
            <path d="M{x - 2.4} {y - 0.6}q-.3 -2.600 1.700 -3.700" fill="none" stroke="#fff" stroke-width="1.300" stroke-linecap="round" opacity=".7" />
          </g>
        {/each}
      {/each}
    </g>
  </g>

  {#if kind.stand === "jug"}
    <path d="M14 -34C30 -38 30 -14 15 -12" fill="none" stroke={STONE_DEEP} stroke-width="4" stroke-linecap="round" />
    <path d="M-10 2C-22 -4 -23 -22 -13 -30C-9 -34 -10 -37 -12 -42H12C10 -37 9 -34 13 -30C23 -22 22 -4 10 2Z" fill={STONE_LIGHT} /><path d="M4 2C14 -6 14 -20 6 -29C2 -34 4 -38 5 -42H12C10 -37 9 -34 13 -30C23 -22 22 -4 10 2Z" fill={STONE} />
    <path d="M-19.300 -18Q0 -13 19.300 -18L19 -10Q0 -5 -19 -10Z" fill={glaze} /><path d="M-14 -44H13L12 -40H-11Z" fill={STONE} />
  {/if}
</g>

<style>
  .ol-sprig {
    animation: ol-up 0.42s cubic-bezier(0.2, 0.8, 0.3, 1) var(--late) backwards;
  }
  .ol-green {
    transform: scale(var(--big));
    transition: transform 0.36s cubic-bezier(0.2, 0.8, 0.3, 1);
  }
  .ol-air {
    transform-origin: 0 -40px;
    animation: ol-air 5.9s ease-in-out calc(var(--late) * -9) infinite alternate;
  }
  .ol-warm {
    opacity: 0;
    transition: opacity 0.4s ease-out;
  }
  .ol-ripe .ol-warm {
    opacity: calc(0.55 + var(--n) * 0.3);
  }
  .ol-fruit {
    transform: scale(0.5);
    transition: transform 0.24s cubic-bezier(0.3, 1.5, 0.5, 1) var(--turn);
  }
  .ol-skin {
    opacity: 0;
    transition: opacity 0.18s ease-out var(--turn);
  }
  .ol-ripe .ol-fruit {
    transform: none;
  }
  .ol-ripe .ol-skin {
    opacity: 1;
  }
  @keyframes ol-up {
    from {
      transform: scale(0.7);
      opacity: 0;
    }
  }
  @keyframes ol-air {
    from {
      transform: rotate(-1.1deg);
    }
    to {
      transform: rotate(1.4deg);
    }
  }
  :global([data-resting]) .ol-air {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .ol-sprig,
    .ol-air {
      animation: none;
    }
    .ol-green,
    .ol-fruit,
    .ol-skin,
    .ol-warm {
      transition: none;
    }
  }
</style>
