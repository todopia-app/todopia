<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { BOAT, BUILDINGS, DOOR, KINDS, SOD, TOWER } from "./buildings";
  import { paintOf } from "./palette";

  interface Props {
    type: FlowerId;
    color: string;
    /** Somebody is home: painted wood, warm windows, smoke. */
    awake: boolean;
    delay?: number;
  }
  /** A house or a boat of the village. Asleep it is grey wood under snow. */
  let { type, color, awake, delay = 0 }: Props = $props();
  const id = $props.id();
  const kind = $derived(KINDS[type]);
  const paint = $derived(paintOf(color));

  const GREY = "var(--nv-grey)";
  const GREY_SIDE = "color-mix(in srgb, var(--nv-grey), var(--roof) 30%)";
  const WINDOW = "color-mix(in srgb, var(--roof), var(--a3) 34%)";
</script>

{#snippet light(x: number, y: number, r: number)}
  <ellipse class="nv-glow" cx={x} cy={y} rx={r} ry={r * 0.8} fill="url(#{id}-warm)" />
{/snippet}

{#snippet smoke(x: number, y: number)}
  <g class="nv-on" transform="translate({x} {y})" fill="var(--nv-smoke)">
    {#each [0, 1, 2, 3] as puff (puff)}<ellipse class="nv-smoke" rx="4.800" ry="4.200" style:animation-delay="{-puff * 1.75 - delay * 9}s" />{/each}
  </g>
{/snippet}

<g class={["nv", { awake }]} style:--nv-paint={paint} style:--nv-delay="{delay}s">
  <defs>
    <radialGradient id="{id}-warm">
      <stop stop-color="#ffc56b" stop-opacity=".62" />
      <stop offset=".45" stop-color="#ffb04d" stop-opacity=".2" />
      <stop offset="1" stop-color="#ff9f3d" stop-opacity="0" />
    </radialGradient>
  </defs>

  {#if kind === "boat"}
    <g class="nv-bob">
      <path d={BOAT.ropes} fill="none" stroke="var(--roof)" stroke-width=".6" opacity=".6" />
      <path d={BOAT.mast} fill="color-mix(in srgb, #8a6a48, var(--roof) 34%)" />
      <path class="nv-off" d={BOAT.furled} fill="color-mix(in srgb, var(--trim), var(--a2) 30%)" />
      <g class="nv-sail">
        <path d={BOAT.sail} fill="var(--trim)" />
        <path d={BOAT.stripe} fill="var(--nv-front)" />
        <path d={BOAT.belly} fill="var(--roof)" opacity=".12" />
      </g>
      <path d={BOAT.hull} fill={GREY} />
      <path d={BOAT.shade} fill={GREY_SIDE} />
      <g class="nv-on">
        <path d={BOAT.hull} fill="var(--nv-front)" />
        <path d={BOAT.shade} fill="var(--nv-side)" />
        <path class="nv-pennant" d="M0 -80L15 -77.500L0 -75Z" fill="var(--red)" />
      </g>
      <path d={BOAT.strakes} fill="none" stroke="var(--roof)" stroke-width=".8" opacity=".5" />
      <path class="nv-snow" d={BOAT.snow} fill="var(--cap)" />
      <g class="nv-on">
        {@render light(-34, -25, 34)}
        <path d="M-36 -23V-29H-32V-23Z" fill="#ffe09a" /><path d="M-37 -29L-34 -32L-31 -29Z" fill="var(--roof)" />
      </g>
    </g>
  {:else}
    {@const { foot, front, side, roof, trim, boards, windows, frames, snow, drift, rest, glow, chimney } = BUILDINGS[kind]}
    <g class="nv-on">{@render light(glow[0], glow[1], glow[2])}</g>
    {#if kind === "rorbu" || kind === "boathouse" || kind === "sauna"}
      <path d={foot} fill="none" stroke="color-mix(in srgb, #6d5a48, var(--roof) 52%)" stroke-width={kind === "sauna" ? 2 : 2.4} />
    {:else}
      <path d={foot} fill="var(--r2)" />
    {/if}
    {#if chimney}
      {@const [x, y] = chimney}
      {#if kind === "sauna"}
        <path d="M{x - 1.8} {y}H{x + 1.8}V{y + 24}H{x - 1.8}ZM{x - 3.2} {y - 2.4}H{x + 3.2}V{y}H{x - 3.2}Z" fill="var(--roof)" />
      {:else}
        <path d="M{x - 3.4} {y}H{x + 3.4}V{y + 12}H{x - 3.4}Z" fill="var(--r1)" /><path d="M{x} {y}H{x + 3.4}V{y + 12}H{x}Z" fill="var(--r2)" />
      {/if}
      {@render smoke(x, y - 5)}
    {/if}
    {#if kind === "lighthouse"}
      <path d={TOWER.light} fill="var(--trim)" /><path d={TOWER.shade} fill="color-mix(in srgb, var(--trim), var(--a3) 34%)" />
      <path d={TOWER.lantern} fill={WINDOW} />
      <g class="nv-on"><path d={TOWER.lantern} fill="#ffdf94" />{@render light(0, -77, 26)}</g>
    {/if}

    <path d={front} fill={GREY} />
    <path d={side} fill={GREY_SIDE} />
    <g class="nv-on">
      <path d={front} fill="var(--nv-front)" />
      <path d={side} fill="var(--nv-side)" />
    </g>
    <path d={boards} fill="none" stroke="var(--roof)" stroke-width=".7" opacity=".26" />
    {#if frames}<path d={frames} fill="none" stroke="var(--trim)" stroke-width="1.500" opacity=".9" />{/if}

    {#if kind === "boathouse"}
      <path d={DOOR.hole} fill="color-mix(in srgb, var(--roof), #000 24%)" />
      <g class="nv-on"><path d={DOOR.hole} fill="#ffc768" /><path d={DOOR.bow} fill="color-mix(in srgb, #6b3f24, var(--roof) 30%)" /></g>
      {#each ["left", "right"] as const as leaf (leaf)}
        <g class="nv-leaf nv-{leaf}">
          <path d={DOOR[leaf]} fill={GREY_SIDE} />
          <path class="nv-on" d={DOOR[leaf]} fill="var(--nv-side)" />
          <path d={leaf === "left" ? "M-20.500 -5L-9.500 -23M-20.500 -14H-9.500" : "M-6.500 -23L4.500 -5M-6.500 -14H4.500"} stroke="var(--trim)" stroke-width="1.200" fill="none" opacity=".8" />
        </g>
      {/each}
    {/if}

    <path d={windows} fill={WINDOW} stroke="var(--trim)" stroke-width="1.300" />
    <path class="nv-on" d={windows} fill="#ffd27a" />
    <!-- The roof -->
    {#if kind === "turf"}
      <path d={roof} fill="var(--roof)" />
      <path d={SOD} fill="color-mix(in srgb, #66763f, var(--roof) calc(18% + var(--n) * 46%))" stroke="color-mix(in srgb, #7f8f4c, var(--roof) calc(18% + var(--n) * 46%))" stroke-width="1" />
    {:else if kind === "church"}
      <path d={roof} fill={GREY_SIDE} />
      <path class="nv-on" d={roof} fill="color-mix(in srgb, var(--nv-front), var(--roof) 52%)" />
      <path d={trim} fill="var(--roof)" />
    {:else}
      <path d={roof} fill="var(--roof)" />
      <path d={trim} fill="var(--trim)" />
    {/if}
    <path d={rest} fill="var(--cap)" opacity=".92" />
    <g class="nv-snow"><path d={snow} fill="var(--cap)" /><path d={drift} fill="color-mix(in srgb, var(--cap), var(--a2) 30%)" /></g>
    {#if kind === "lighthouse"}
      <g class="nv-on"><g transform="translate(0 -77)"><path class="nv-beam" d="M0 -2L150 -20V18L0 2Z" fill="url(#{id}-beam)" /></g></g>
      <defs><linearGradient id="{id}-beam"><stop stop-color="#ffe7a8" stop-opacity=".7" /><stop offset="1" stop-color="#ffe7a8" stop-opacity="0" /></linearGradient></defs>
    {/if}
  {/if}
</g>

<style>
  .nv {
    --nv-front: color-mix(in srgb, var(--nv-paint), var(--roof) calc(var(--n) * 30%));
    --nv-side: color-mix(in srgb, var(--nv-paint), var(--roof) calc(26% + var(--n) * 28%));
    --nv-grey: color-mix(in srgb, var(--a2), var(--r2) 34%);
    --nv-smoke: color-mix(in srgb, #fff, var(--s2) 34%);
    animation: nv-come 0.6s ease-out var(--nv-delay) backwards;
  }
  .nv-on,
  .nv-off,
  .nv-snow,
  .nv-sail,
  .nv-leaf {
    transition: opacity 0.36s cubic-bezier(0.25, 0.4, 0.3, 1), transform 0.42s cubic-bezier(0.25, 0.4, 0.3, 1);
  }
  .nv-on {
    opacity: 0;
  }
  .awake .nv-on {
    opacity: 1;
  }
  .awake .nv-off {
    opacity: 0;
  }
  /* The snow slides down the roof; while more is falling (--nw-white) it lies there again. */
  .awake .nv-snow {
    --nv-slid: calc(1 - var(--nw-white, 0));
    opacity: var(--nw-white, 0);
    transform: translate(calc(var(--nv-slid) * 5px), calc(var(--nv-slid) * 7px));
  }
  .nv-sail {
    transform: scaleY(0);
    transform-origin: 0 -70px;
  }
  .awake .nv-sail {
    transform: none;
  }
  .nv-left {
    transform-origin: -22px 0;
  }
  .nv-right {
    transform-origin: 6px 0;
  }
  .awake .nv-leaf {
    transform: scaleX(0.24);
  }
  .nv-glow {
    /* --nw-lit: the night, or as much of it as dark clouds bring. */
    opacity: calc(0.1 + var(--nw-lit, var(--n)) * 0.9);
  }
  .nv-smoke {
    opacity: 0;
    animation: nv-smoke 7s linear infinite;
  }
  .nv-bob {
    animation: nv-bob 5.3s ease-in-out infinite alternate;
  }
  .nv-pennant {
    transform-origin: 0 -77px;
    animation: nv-wave 1.9s ease-in-out infinite alternate;
  }
  .nv-beam {
    opacity: calc((var(--nw-lit, var(--n)) - 0.3) * 1.2);
    animation: nv-sweep 13s linear infinite;
  }
  :global([data-resting]) :is(.nv-smoke, .nv-bob, .nv-pennant, .nv-beam) {
    animation-play-state: paused;
  }
  @keyframes nv-come {
    from {
      opacity: 0;
    }
  }
  @keyframes nv-smoke {
    0% {
      transform: scale(0.35);
      opacity: 0;
    }
    12% {
      opacity: 0.6;
    }
    55% {
      opacity: 0.38;
    }
    100% {
      transform: translate(19px, -31px) scale(2.2);
      opacity: 0;
    }
  }
  @keyframes nv-bob {
    from {
      transform: translateY(-0.6px) rotate(-1deg);
    }
    to {
      transform: translateY(1px) rotate(1.2deg);
    }
  }
  @keyframes nv-wave {
    from {
      transform: scaleX(1) skewY(-4deg);
    }
    to {
      transform: scaleX(0.82) skewY(7deg);
    }
  }
  @keyframes nv-sweep {
    0%,
    100% {
      transform: scaleX(1);
    }
    25%,
    75% {
      transform: scaleX(0);
    }
    50% {
      transform: scaleX(-1);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .nv,
    .nv-smoke,
    .nv-bob,
    .nv-pennant,
    .nv-beam {
      animation: none;
    }
    .nv-on,
    .nv-off,
    .nv-snow,
    .nv-sail,
    .nv-leaf {
      transition: none;
    }
  }
</style>
