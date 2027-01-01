<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { mix, WHITE } from "../../art/colour";
  import { gemStar } from "./star";

  interface Props {
    type: FlowerId;
    color: string;
    growth: number;
    bloom: boolean;
    delay: number;
  }
  /** A crystal that stands on 0,0; open, a small star shines at its tip. It moves as `Flower` does. */
  let { type, color, growth, bloom, delay }: Props = $props();
  const id = $props.id();

  const GLASS = "#a9bdf5";
  const NAVY = "#1a2657";
  const lit = $derived(mix(color, WHITE, 0.58));
  const body = $derived(mix(color, WHITE, 0.22));
  const shade = $derived(mix(color, NAVY, 0.16));
  const glassLight = $derived(mix(mix(color, GLASS, 0.78), WHITE, 0.34));
  const glassShade = $derived(mix(mix(color, GLASS, 0.72), NAVY, 0.3));

  /** The stars of a head, one over the other: rays, their length, their waist, a turn. */
  const CUTS: Readonly<Record<FlowerId, readonly (readonly [rays: number, outer: number, inner: number, turn: number])[]>> = {
    daisy: [[8, 29, 9, 0]],
    tulip: [[4, 34, 7.5, 0]],
    cosmos: [[6, 30, 10, 0]],
    pansy: [[5, 31, 12.5, 0]],
    bell: [[4, 20, 8, Math.PI / 4], [4, 33, 6.5, 0]],
    poppy: [[6, 25, 16, 0], [6, 14, 7, Math.PI / 6]],
    spire: [[3, 27, 9, 0], [3, 27, 9, Math.PI / 3]],
  };
  const cuts = $derived(CUTS[type].map(([rays, outer, inner, turn]) => gemStar(rays, outer, inner, turn)));
</script>

<g class={["flower", { bloom }]} style:--g={growth} style:--d="{delay}s">
  <defs>
    <radialGradient id="{id}-glow">
      <stop stop-color={lit} stop-opacity=".75" />
      <stop offset=".4" stop-color={color} stop-opacity=".34" />
      <stop offset="1" stop-color={color} stop-opacity="0" />
    </radialGradient>
  </defs>
  <g class="stem">
    <path d="M-4 3L-1.8 -88L0 -96V3Z" fill={glassLight} />
    <path d="M4 3L1.8 -88L0 -96V3Z" fill={glassShade} />
  </g>
  <g class="leaves">
    <path d="M-4 3L-22 -32L-13 -40L0 -6V3Z" fill={glassShade} />
    <path d="M-13 -40L0 -6L-14 3H-19L-22 -32Z" fill={glassLight} opacity=".85" />
    <path d="M3 3L12 -46L20 -36L18 3Z" fill={glassShade} />
    <path d="M3 3L12 -46L11 3Z" fill={glassLight} />
    <path d="M18 3L25 -16L29 -10L27 3Z" fill={glassLight} opacity=".8" />
  </g>
  <g class="head">
    <g class="bud">
      <path d="M0 8L-12 -6L-8 -19L0 -30Z" fill={mix(color, WHITE, 0.4)} />
      <path d="M0 8L12 -6L8 -19L0 -30Z" fill={shade} />
      <path d="M0 8L-12 -6L0 -10L12 -6Z" fill={body} />
      <path d="M0 -30L-4 -14L0 -10L4 -14Z" fill={WHITE} opacity=".5" />
    </g>
    <g class="petals">
      <circle class="around" r="58" fill="url(#{id}-glow)" />
      {#each cuts as { light, dark }, i (i)}
        <path d={dark} fill={i ? body : shade} />
        <path d={light} fill={i ? lit : body} />
      {/each}
      <circle r="5.4" fill={WHITE} />
    </g>
  </g>
</g>
