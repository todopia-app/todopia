<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { mix, WHITE } from "../../art/colour";

  interface Props {
    type: FlowerId;
    color: string;
    growth: number;
    /** How much of the habit is done: the candle glimmers before it is lit. */
    share: number;
    lit: boolean;
    delay: number;
  }
  /** A paper lantern on a stake that stands on 0,0. It grows as `Flower` does. */
  let { type, color, growth, share, lit, delay }: Props = $props();
  const id = $props.id();

  interface Shape {
    /** The paper, around 0,0. */
    paper: string;
    /** Bamboo hoops or a wooden frame. */
    ribs: string;
    top: number;
    bottom: number;
    /** Half the width of the lids. */
    lid: number;
  }
  const SHAPES: Readonly<Record<FlowerId, Shape>> = {
    daisy: { paper: "M-8 -19C-27 -14 -27 14 -8 19H8C27 14 27 -14 8 -19Z", ribs: "M-17 -12Q0 -8 17 -12M-21 -4Q0 1 21 -4M-21 5Q0 10 21 5M-16 13Q0 17 16 13", top: -19, bottom: 19, lid: 9 },
    tulip: { paper: "M-7 -26C-19 -18 -19 18 -7 26H7C19 18 19 -18 7 -26Z", ribs: "M-13 -17Q0 -13 13 -17M-16 -8Q0 -4 16 -8M-16 1Q0 5 16 1M-16 10Q0 14 16 10M-12 19Q0 22 12 19", top: -26, bottom: 26, lid: 8 },
    cosmos: { paper: "M-9 -14C-31 -11 -31 11 -9 14H9C31 11 31 -11 9 -14Z", ribs: "M-20 -9Q0 -5 20 -9M-25 -1Q0 4 25 -1M-21 8Q0 12 21 8", top: -14, bottom: 14, lid: 10 },
    pansy: { paper: "M-15 -21H15V21H-15Z", ribs: "M-15 -21V21M15 -21V21M-15 -7H15M-15 7H15M0 -21V21", top: -21, bottom: 21, lid: 18 },
    bell: { paper: "M-7 -23C-13 -12 -15 0 -21 18Q0 25 21 18C15 0 13 -12 7 -23Z", ribs: "M-11 -13Q0 -10 11 -13M-14 -3Q0 1 14 -3M-17 8Q0 13 17 8", top: -23, bottom: 21, lid: 8 },
    poppy: { paper: "M-10 -22H10L21 -4L12 20H-12L-21 -4Z", ribs: "M-21 -4H21M-10 -22L-7 -4L-9 20M10 -22L7 -4L9 20", top: -22, bottom: 20, lid: 12 },
    spire: { paper: "M-6 -32C-15 -28 -15 -18 -7 -14C-20 -11 -20 3 -8 6C-22 10 -20 25 -8 27H8C20 25 22 10 8 6C20 3 20 -11 7 -14C15 -18 15 -28 6 -32Z", ribs: "M-12 -23Q0 -20 12 -23M-7 -14H7M-17 -4Q0 0 17 -4M-8 6H8M-18 16Q0 21 18 16", top: -32, bottom: 27, lid: 7 },
  };
  const shape = $derived(SHAPES[type]);
  /** Dry paper keeps a hint of its colour. */
  const dry = $derived(mix(mix(color, "#8b8d86", 0.62), "#1c2120", 0.3));
</script>

<g class={["flower lantern", { lit }]} style:--g={growth} style:--d="{delay}s">
  <defs>
    <radialGradient id="{id}-paper" cy=".62" r=".72">
      <stop stop-color="#fff6dc" />
      <stop offset=".34" stop-color={mix(color, WHITE, 0.5)} />
      <stop offset="1" stop-color={color} />
    </radialGradient>
    <radialGradient id="{id}-halo">
      <stop stop-color={mix(color, WHITE, 0.3)} stop-opacity=".6" />
      <stop offset=".42" stop-color={color} stop-opacity=".22" />
      <stop offset="1" stop-color={color} stop-opacity="0" />
    </radialGradient>
  </defs>
  <g class="stem"><path d="M0 4V-92" stroke="var(--c2)" stroke-width="4.4" stroke-linecap="round" /><path d="M-1 4V-92" stroke="var(--c1)" stroke-width="1.6" stroke-linecap="round" /></g>
  <g class="head">
    <circle class="light around" r="72" fill="url(#{id}-halo)" />
    <g class="body"><g class="sway">
      <path d={shape.paper} fill={dry} />
      <path class="light" d={shape.paper} fill="url(#{id}-paper)" style:--share={share * 0.3} />
      <path d={shape.ribs} fill="none" stroke="#1b1512" stroke-width="1.1" opacity=".3" />
      <path d="M{-shape.lid} {shape.top}H{shape.lid}M{-shape.lid} {shape.bottom}H{shape.lid}" stroke="#2a211c" stroke-width="4" stroke-linecap="round" />
      <path d="M0 {shape.top - 2}V{shape.top - 7}" stroke="#2a211c" stroke-width="2.4" stroke-linecap="round" />
    </g></g>
  </g>
</g>

<style>
  /* Folded small until it is lit. */
  .body {
    transform: scale(calc(0.5 + var(--g) * 0.56));
    transition: transform 1.1s var(--sp);
  }
  .light {
    opacity: var(--share, 0);
    transition: opacity 0.9s 0.15s;
  }
  .lit .light {
    opacity: 1;
  }
</style>
