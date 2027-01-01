<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { mix, WHITE } from "../../art/colour";
  import { below, CRACKS, FLOORS, HAIRS, KINDS, LANDS, MARIA, PITS, PLATES, POLE, R, RAYS, VEILS, WALLS, WEATHER } from "./worlds";

  interface Props {
    type: FlowerId;
    color: string;
    lit: boolean;
    /** How much of the habit is done: the crescent grows with it. */
    share: number;
    /** Where the sun is, in degrees clockwise from the right. */
    sunward: number;
    delay?: number;
  }
  /** A world the habit lights: a dark disc with a hair of light until the sun sweeps over it. */
  let { type, color, lit, share, sunward, delay = 0 }: Props = $props();
  const id = $props.id();
  const kind = $derived(KINDS[type]);

  const BLACK = "#000000";
  const pale = $derived(mix(color, WHITE, 0.55));
  const light = $derived(mix(color, WHITE, 0.28));
  const stone = $derived(mix(color, "#8d8680", 0.42));

  /** The parallels of the two giants, from north to south, with how light each band is. */
  const TILT = 0.3;
  const BANDS = [64, 52, 43, 36, 27, 21, 14, 4, -5, -12, -17, -28, -36, -47, -60, -72];
  const TONES = [0.1, -0.2, 0.3, 0.02, 0.46, 0.2, -0.36, 0.3, 0.58, 0.36, -0.44, -0.2, 0.26, -0.12, 0.12, -0.3];
  const tone = (share: number, soft: number) => (share > 0 ? mix(color, WHITE, share * soft) : mix(color, BLACK, -share * soft));

  const awayBy = $derived((far: number) => `translate(${(-Math.cos((sunward * Math.PI) / 180) * far).toFixed(2)} ${(-Math.sin((sunward * Math.PI) / 180) * far).toFixed(2)})`);

  const RING_TILT = -16;
  const [RING_X, RING_Y] = [R * 1.72, R * 0.42];
  const ringHalf = (side: 0 | 1) => `M${-RING_X} 0A${RING_X} ${RING_Y} 0 0 ${side} ${RING_X} 0H${R * 1.16}A${R * 1.16} ${(R * 1.16 * RING_Y) / RING_X} 0 0 ${side ? 0 : 1} ${-R * 1.16} 0Z`;
  /** The dark comes from the side away from the sun. */
  const dusk = $derived(lit ? -R * 2.4 : -2.3 - Math.min(1, share) * R * 0.7);
</script>

{#snippet halfRing(side: 0 | 1)}
  <path class="ow-ring" d={ringHalf(side)} transform="rotate({RING_TILT})" fill="url(#{id}-ring)" />
{/snippet}

<g class={["ow", { lit }]} style:--ow-delay="{delay}s">
  <defs>
    <!-- What shades the ball reaches a hair over it, so that no lit edge is left in the dark. -->
    <clipPath id="{id}-ball"><circle r={R - 0.4} /></clipPath>
    <clipPath id="{id}-over"><circle r={R + 0.4} /></clipPath>
    <radialGradient id="{id}-halo">
      <stop offset=".5" stop-color={light} stop-opacity={kind === "star" ? 0.62 : 0.3} />
      <stop offset={kind === "star" ? 0.62 : 0.56} stop-color={color} stop-opacity={kind === "star" ? 0.36 : 0.12} />
      <stop offset=".76" stop-color={color} stop-opacity={kind === "star" ? 0.1 : 0.04} />
      <stop offset="1" stop-color={color} stop-opacity="0" />
    </radialGradient>
    <!-- Day on one side, the soft edge of the night, and the limb darker than the middle -->
    <radialGradient id="{id}-night" gradientUnits="userSpaceOnUse" cx={R * 0.62} cy="0" r={R * 1.66}>
      <stop stop-color="#fff" stop-opacity=".2" />
      <stop offset=".2" stop-color="#fff" stop-opacity=".04" />
      <stop offset=".34" stop-color="#000" stop-opacity="0" />
      <stop offset=".6" stop-color="#000" stop-opacity=".32" />
      <stop offset=".8" stop-color="#000" stop-opacity=".78" />
      <stop offset="1" stop-color="#000" stop-opacity=".97" />
    </radialGradient>
    <radialGradient id="{id}-limb" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={R + 0.4}>
      <stop offset=".72" stop-color="#000" stop-opacity="0" />
      <stop offset=".97" stop-color="#000" stop-opacity=".4" />
      <stop offset="1" stop-color="#000" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="{id}-shade">
      <stop stop-color="#08090c" />
      <stop offset=".92" stop-color="#030304" />
      <stop offset="1" stop-color="#030304" stop-opacity="0" />
    </radialGradient>
    {#if kind === "star"}
      <radialGradient id="{id}-fire">
        <stop stop-color="#fff" />
        <stop offset=".4" stop-color={mix(color, WHITE, 0.78)} />
        <stop offset=".76" stop-color={light} />
        <stop offset="1" stop-color={color} />
      </radialGradient>
    {:else if kind === "rings"}
      <radialGradient id="{id}-ring" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={RING_X} gradientTransform="scale(1 {RING_Y / RING_X})">
        <stop offset=".68" stop-color={pale} stop-opacity=".1" />
        <stop offset=".74" stop-color={pale} stop-opacity=".5" />
        <stop offset=".8" stop-color={pale} stop-opacity=".92" />
        <stop offset=".865" stop-color={pale} stop-opacity=".8" />
        <stop offset=".875" stop-color={pale} stop-opacity=".06" />
        <stop offset=".9" stop-color={pale} stop-opacity=".06" />
        <stop offset=".91" stop-color={pale} stop-opacity=".62" />
        <stop offset=".98" stop-color={pale} stop-opacity=".44" />
        <stop offset="1" stop-color={pale} stop-opacity="0" />
      </radialGradient>
    {/if}
  </defs>

  <circle class="ow-halo" r={R * 2} fill="url(#{id}-halo)" />
  {#if kind === "star"}<ellipse class="ow-halo" rx={R * 2.7} ry={R * 1.6} transform="rotate(-24)" fill="url(#{id}-halo)" fill-opacity=".45" />{/if}
  {#if kind === "rings"}{@render halfRing(1)}{/if}

  <g clip-path="url(#{id}-ball)">
    {#if kind === "rock"}
      <circle r={R} fill={mix(stone, WHITE, 0.16)} />
      <path d={MARIA} fill={mix(stone, BLACK, 0.44)} opacity=".5" />
      <path d={RAYS} fill={mix(stone, WHITE, 0.6)} opacity=".4" />
      <!-- The wall away from the sun is lit, the one towards it throws a shadow. -->
      <path d={WALLS} fill={mix(stone, WHITE, 0.5)} transform={awayBy(0.5)} opacity=".8" />
      <path d={PITS} fill={mix(stone, BLACK, 0.52)} />
      <path d={FLOORS} fill={mix(stone, BLACK, 0.14)} transform={awayBy(0.45)} />
    {:else if kind === "ocean"}
      <circle r={R} fill={mix(color, "#0b2a52", 0.4)} />
      <path d={LANDS} fill={mix(color, "#b9a878", 0.62)} />
      <path d={LANDS} fill={mix(color, "#3f5c3a", 0.66)} transform="translate(-1.600 1.400) scale(.86)" opacity=".7" />
      <path d={POLE} fill="#f4f8fb" opacity=".9" />
      <path d={VEILS} fill="#fff" opacity=".26" />
      <path d={WEATHER} fill="#fff" opacity=".72" />
    {:else if kind === "bands" || kind === "rings"}
      {@const soft = kind === "bands" ? 1 : 0.34}
      <g transform="rotate({kind === 'rings' ? RING_TILT : -11})">
        <circle r={R} fill={tone(-0.34, soft)} />
        {#each BANDS as latitude, i (latitude)}
          <path d={below(latitude, R, TILT)} fill={tone(TONES[i]!, soft)} />
        {/each}
        {#if kind === "bands"}
          <ellipse cx="7" cy="15" rx="6.200" ry="3.200" fill={mix(color, WHITE, 0.42)} opacity=".7" />
          <ellipse cx="7" cy="15" rx="4.800" ry="2.200" fill={mix(color, "#8a3a22", 0.42)} opacity=".85" />
        {:else}
          <!-- The ring's shadow falls on the ball -->
          <path d="M{-R * 1.1} -1A{R * 1.1} {R * 0.3} 0 0 0 {R * 1.1} -1V1.500A{R * 1.1} {R * 0.34} 0 0 1 {-R * 1.1} 1.500Z" fill="#000" opacity=".42" transform="translate(0 -1.500)" />
        {/if}
      </g>
    {:else if kind === "ice"}
      <circle r={R} fill={mix(color, "#f2f8ff", 0.76)} />
      <path d={LANDS} fill={mix(color, "#f2f8ff", 0.5)} opacity=".6" />
      <path d={HAIRS} fill="none" stroke={mix(color, BLACK, 0.12)} stroke-width=".4" opacity=".5" />
      <path d={CRACKS} fill="none" stroke={mix(color, BLACK, 0.1)} stroke-width="1.300" stroke-linejoin="round" opacity=".55" />
      <path d={CRACKS} fill="none" stroke={mix(color, WHITE, 0.6)} stroke-width=".4" opacity=".9" />
      <path d={POLE} fill="#fff" />
    {:else if kind === "lava"}
      <circle r={R} fill={mix(color, "#ffe9b0", 0.5)} />
      <circle r={R} fill={mix(color, "#ff5a1e", 0.35)} opacity=".55" />
      <path d={PLATES} fill={mix(color, "#120c0c", 0.84)} />
      <path d={LANDS} fill={mix(color, "#140d0c", 0.86)} opacity=".78" />
    {:else}
      <circle r={R} fill="url(#{id}-fire)" />
    {/if}
  </g>
  {#if kind !== "star"}
    <circle r={R + 0.4} fill="url(#{id}-limb)" />
    <circle r={R + 0.4} fill="url(#{id}-night)" transform="rotate({sunward})" />
    <!-- What glows, glows at night, too -->
    {#if kind === "lava"}<path clip-path="url(#{id}-ball)" d={PLATES} fill="none" stroke={mix(color, "#ff8a3c", 0.4)} stroke-width=".7" opacity=".5" />{/if}
  {/if}
  <g clip-path="url(#{id}-over)">
    <g transform="rotate({sunward})">
      <circle class="ow-dusk" r={R * 1.08} fill="url(#{id}-shade)" style:transform="translateX({dusk.toFixed(2)}px)" />
    </g>
  </g>
  <path class="ow-hair" class:ow-fire={kind === "star"} transform="rotate({sunward})" d="M8 {-Math.sqrt(R * R - 64)}A{R} {R} 0 0 1 8 {Math.sqrt(R * R - 64)}A{R * 1.03} {R * 1.03} 0 0 0 8 {-Math.sqrt(R * R - 64)}Z" fill={pale} />
  {#if kind === "rings"}{@render halfRing(0)}{/if}
</g>

<style>
  .ow {
    animation: ow-come 0.7s ease-out var(--ow-delay) backwards;
  }
  .ow-dusk,
  .ow-halo,
  .ow-ring,
  .ow-hair {
    transition-duration: 0.4s;
    transition-timing-function: cubic-bezier(0.3, 0.2, 0.4, 1);
  }
  .ow-dusk {
    transition-property: transform;
  }
  .ow-halo,
  .ow-ring,
  .ow-hair {
    transition-property: opacity;
  }
  .ow-halo {
    opacity: 0;
  }
  .ow-ring {
    opacity: 0.13;
  }
  .ow-hair {
    opacity: 0.9;
  }
  .lit :is(.ow-halo, .ow-ring) {
    opacity: 1;
  }
  .lit .ow-hair {
    opacity: 0.42;
  }
  .lit .ow-fire {
    opacity: 0;
  }
  @keyframes ow-come {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ow {
      animation: none;
    }
    .ow-dusk,
    .ow-halo,
    .ow-ring,
    .ow-hair {
      transition: none;
    }
  }
</style>
