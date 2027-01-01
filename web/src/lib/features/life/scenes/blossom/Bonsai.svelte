<script module lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { puff, strewn } from "./petals";

  interface Pad {
    x: number;
    y: number;
    w: number;
    h: number;
  }
  /** A way to train a small tree: its wood, and where the blossom sits. It stands on 0,0 in its pot. */
  interface Form {
    wood: string;
    twigs: string;
    pads: readonly Pad[];
  }
  const FORMS: Readonly<Record<FlowerId, Form>> = {
    // Upright, one round crown.
    daisy: { wood: "M0 0C3 -14 -4 -26 0 -44", twigs: "M-1 -26L-17 -42M0 -32L16 -46M0 -44L-3 -60", pads: [{ x: -15, y: -46, w: 36, h: 30 }, { x: 16, y: -49, w: 36, h: 30 }, { x: 0, y: -65, w: 44, h: 34 }] },
    // Leaning, with three layered clouds.
    cosmos: { wood: "M2 0C-10 -12 12 -24 2 -40S-4 -56 2 -64", twigs: "M4 -24L22 -34M2 -40L-19 -48", pads: [{ x: 23, y: -39, w: 36, h: 21 }, { x: -19, y: -53, w: 38, h: 22 }, { x: 4, y: -74, w: 40, h: 26 }] },
    // Windswept to the right.
    pansy: { wood: "M-6 0C-10 -16 0 -30 10 -44", twigs: "M-6 -20L15 -28M2 -34L-9 -50M10 -44L28 -54", pads: [{ x: 21, y: -32, w: 32, h: 19 }, { x: -9, y: -57, w: 34, h: 26 }, { x: 24, y: -62, w: 42, h: 29 }] },
    // Two trunks.
    poppy: { wood: "M0 0C-2 -12 -14 -22 -14 -40M0 -4C5 -18 14 -26 14 -50", twigs: "M-14 -36L-23 -47M14 -42L25 -54M14 -44L6 -60", pads: [{ x: -18, y: -52, w: 38, h: 32 }, { x: 18, y: -64, w: 42, h: 36 }] },
    // Weeping.
    bell: { wood: "M0 0C5 -20 -6 -36 1 -58", twigs: "M1 -56C-14 -72 -26 -54 -26 -34M1 -56C16 -74 28 -56 27 -30M0 -52C-6 -66 -13 -48 -13 -28M2 -54C8 -68 15 -50 14 -24", pads: [{ x: -26, y: -40, w: 17, h: 36 }, { x: 27, y: -38, w: 17, h: 40 }, { x: -12, y: -46, w: 18, h: 40 }, { x: 13, y: -44, w: 18, h: 44 }, { x: 0, y: -68, w: 46, h: 24 }] },
    // A tall flame.
    tulip: { wood: "M0 0C-3 -20 3 -40 0 -62", twigs: "M0 -24L-13 -36M0 -32L13 -46", pads: [{ x: -10, y: -39, w: 28, h: 25 }, { x: 11, y: -50, w: 29, h: 28 }, { x: 0, y: -72, w: 32, h: 38 }] },
    // An umbrella.
    spire: { wood: "M0 0C7 -12 -7 -26 0 -46", twigs: "M0 -40C-8 -50 -18 -50 -25 -54M0 -40C8 -52 18 -52 25 -56", pads: [{ x: -22, y: -57, w: 34, h: 25 }, { x: 22, y: -59, w: 34, h: 25 }, { x: 0, y: -66, w: 46, h: 30 }] },
  };

  interface Blossom {
    clouds: string;
    lights: string;
    shades: string;
    flowers: string;
    buds: { x: number; y: number }[];
  }
  const blossomOf = ({ pads }: Form, seed: number): Blossom => ({
    shades: pads.map(({ x, y, w, h }, i) => puff(x + 1, y + h * 0.13, w, h, seed * 9 + i)).join(""),
    clouds: pads.map(({ x, y, w, h }, i) => puff(x, y - h * 0.04, w * 0.95, h * 0.86, seed * 9 + i + 3)).join(""),
    lights: pads.map(({ x, y, w, h }, i) => puff(x - w * 0.1, y - h * 0.2, w * 0.6, h * 0.44, seed * 9 + i + 6)).join(""),
    flowers: pads.map(({ x, y, w, h }, i) => strewn(4, x, y, w * 0.9, h * 0.8, 4.2, seed * 11 + i)).join(""),
    buds: pads.flatMap(({ x, y, w, h }) => [
      { x: x - w * 0.18, y: y + h * 0.1 },
      { x: x + w * 0.2, y: y - h * 0.05 },
      { x, y: y - h * 0.26 },
    ]),
  });
  const BLOSSOMS = Object.fromEntries(Object.entries(FORMS).map(([id, form], i) => [id, blossomOf(form, i)])) as Record<FlowerId, Blossom>;

  const GLAZES = [
    { pot: "#4f6f9a", rim: "#6f8db5" },
    { pot: "#e9dfd3", rim: "#f8f1e8" },
    { pot: "#6f9e95", rim: "#92bbb1" },
    { pot: "#8c5b5a", rim: "#a97472" },
  ];
</script>

<script lang="ts">
  import { mix, WHITE } from "../../art/colour";

  interface Props {
    form: FlowerId;
    color: string;
    /** 0 to 1. */
    growth: number;
    bloom: boolean;
    delay: number;
    /** Which glaze its pot has. */
    pot: number;
  }
  /** A little cherry tree in a round pot: leaves and buds, then a cloud of blossom in the habit's colour. */
  let { form, color, growth, bloom, delay, pot }: Props = $props();

  /** A sapling is small, but never so small that its leaves are lost against the pond. */
  const size = $derived(bloom ? growth : 0.36 + growth * 0.72);
  const tree = $derived(FORMS[form]);
  const blossom = $derived(BLOSSOMS[form]);
  const glaze = $derived(GLAZES[pot % GLAZES.length]!);
  const dim = (from: string, share: number) => `color-mix(in srgb, ${from}, #1b1440 calc(var(--n) * ${share}%))`;
</script>

<g class={["bonsai", { bloom }]} style:--g={size} style:--d="{delay}s">
  <ellipse cy="1" rx="31" ry="4.5" fill="#1d2f33" opacity=".2" />
  <g transform="translate(0 -23)">
    <g class="grown">
      <g class="breeze">
        <path d={tree.wood} fill="none" stroke={dim("#6d4a48", 45)} stroke-width="6.4" stroke-linecap="round" />
        <path d={tree.twigs} fill="none" stroke={dim("#6d4a48", 45)} stroke-width="2.6" stroke-linecap="round" />
        <g class="shoots">
          {#each blossom.buds as { x, y }, i (i)}
            {#if i % 3 === 2}
              <circle cx={x} cy={y} r="6" fill={mix(color, "#e2487e", 0.12)} />
              <circle cx={x - 1.6} cy={y - 1.8} r="2.2" fill="#fff" opacity=".45" />
            {:else}
              <path transform="translate({x} {y}) rotate({i * 47})" d="M-10 0Q0 -9 10 0Q0 9 -10 0Z" fill={dim(i % 2 ? "#9ccb82" : "#6fb070", 42)} />
            {/if}
          {/each}
        </g>
        <g class="blossom">
          <path d={blossom.shades} fill={mix(color, "#7a2f62", 0.22)} />
          <path d={blossom.clouds} fill={mix(color, WHITE, 0.22)} />
          <path d={blossom.lights} fill={mix(color, WHITE, 0.5)} />
          <path d={blossom.flowers} fill="#fff" opacity=".9" />
        </g>
      </g>
    </g>
  </g>
  <path d="M-22 -24H22C24 -10 17 0 11 0H-11C-17 0 -24 -10 -22 -24Z" fill={dim(glaze.pot, 48)} />
  <path d="M-18 -19C-18 -9 -14 -3 -10 -2C-13 -8 -14 -14 -13 -19Z" fill="#fff" opacity=".28" />
  <rect x="-25" y="-28" width="50" height="6.5" rx="3.2" fill={dim(glaze.rim, 48)} />
  <path d="M-20 -28Q0 -34 20 -28Z" fill={dim("#7fa56a", 50)} />
</g>

<style>
  .bonsai {
    animation: rise 1.2s cubic-bezier(0.34, 1.56, 0.64, 1) var(--d) backwards;
  }
  .grown {
    transform: scale(var(--g));
    transition: transform 1.15s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .breeze {
    animation: breeze 6s ease-in-out infinite alternate;
    animation-delay: calc(var(--d) * -6);
  }
  .shoots {
    transition: opacity 0.5s 0.2s;
  }
  .bloom .shoots {
    opacity: 0;
  }
  .blossom {
    transform: translateY(-34px) scale(0);
    transition: transform 0.45s ease-in;
  }
  .bloom .blossom {
    transform: none;
    transition: transform 1.1s cubic-bezier(0.34, 1.56, 0.64, 1) 0.18s;
  }
  :global(.spot):hover .grown {
    transform: scale(calc(var(--g) * 1.06));
  }
  :global([data-resting]) .breeze {
    animation-play-state: paused;
  }
  @keyframes rise {
    from {
      transform: scale(0);
    }
  }
  @keyframes breeze {
    from {
      transform: rotate(-1.6deg);
    }
    to {
      transform: rotate(1.8deg);
    }
  }
</style>
