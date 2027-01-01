<script lang="ts">
  import { FIRS } from "./firs";

  /** The village round its square: houses whose windows light up one after another, the church and the great tree. */
  let { hour, glow, dim }: { hour: number; glow: string; /** How far dark clouds have come, 0 to 1: one house after another lights its lamp. */ dim: number } = $props();

  interface House {
    x: number;
    y: number;
    width: number;
    wall: number;
    roof: number;
    colour: string;
    /** The hour its people light the lamp. */
    lampAt: number;
    smokes?: boolean;
    /** Farther up the slope. */
    scale?: number;
  }
  /** Seen from the gable. */
  const GABLES: House[] = [
    { x: 1034, y: 340, width: 44, wall: 28, roof: 34, colour: "#c79a63", lampAt: 15.8, scale: 0.66 },
    { x: 1178, y: 338, width: 46, wall: 30, roof: 36, colour: "#a14a3c", lampAt: 16.6, smokes: true, scale: 0.7 },
    { x: 664, y: 364, width: 44, wall: 30, roof: 34, colour: "#b0563f", lampAt: 15.6 },
    { x: 962, y: 362, width: 46, wall: 34, roof: 36, colour: "#c98a4b", lampAt: 16.4 },
    { x: 1086, y: 360, width: 48, wall: 32, roof: 38, colour: "#8d4038", lampAt: 15.2, smokes: true },
    { x: 1206, y: 360, width: 44, wall: 30, roof: 33, colour: "#5f7f74", lampAt: 16.9 },
  ];
  /** Seen from the long side. */
  const UPHILL: House[] = [
    { x: 1110, y: 334, width: 64, wall: 24, roof: 27, colour: "#dcbf93", lampAt: 16.2, scale: 0.68 },
    { x: 1246, y: 340, width: 64, wall: 24, roof: 27, colour: "#7f8f7c", lampAt: 15.5, scale: 0.7 },
  ];
  const LONG: House[] = [
    { x: 724, y: 366, width: 66, wall: 26, roof: 28, colour: "#d9b382", lampAt: 16.1, smokes: true },
    { x: 1020, y: 372, width: 70, wall: 27, roof: 30, colour: "#a14a3c", lampAt: 16.7, smokes: true },
    { x: 1148, y: 370, width: 66, wall: 26, roof: 28, colour: "#dcbf93", lampAt: 15.9 },
    { x: 1268, y: 366, width: 72, wall: 28, roof: 30, colour: "#b6603f", lampAt: 16.3, smokes: true },
  ];
  const MORNING = 7.4;
  const isLit = (from: number) => hour >= from || hour < MORNING || dim * 1.7 > from - 15;
  const lamp = (from: number) => (isLit(from) ? "#ffd884" : "color-mix(in srgb, #54697c, var(--f2) calc(var(--n) * 50%))");
  const paint = (colour: string) => `color-mix(in srgb, ${colour}, var(--wall) calc(12% + var(--n) * 52%))`;

  const TREE = FIRS.poppy.shape;
  const dots = (every: number) =>
    TREE.lights
      .filter((_, i) => i % 3 === every)
      .map(({ x, y }) => `M${x} ${y}h0`)
      .join("");
  const BULBS = ["#fff1bd", "#ff8f7d", "#9fe3c0"];
  const LAMPS = [742, 862, 1052, 1190];
</script>

{#snippet pane(x: number, y: number, width: number, height: number, from: number)}
  <rect class="pane" {x} {y} {width} {height} rx="1.2" fill={lamp(from)} />
  <path d="M{x + width / 2} {y}v{height}M{x} {y + height * 0.45}h{width}" stroke="#4a2f28" stroke-width="1.1" opacity=".55" />
{/snippet}

{#snippet smoke(x: number, y: number)}
  <g transform="translate({x} {y})" fill="var(--cap)">
    {#each [0, 1, 2, 3] as i (i)}<circle class="smoke" r="6" style:animation-delay="{-i * 1.6}s" />{/each}
  </g>
{/snippet}

{#snippet gable({ x, y, width, wall, roof, colour, lampAt, smokes, scale = 1 }: House)}
  {@const half = width / 2}
  <g transform="translate({x} {y}) scale({scale})">
    {#if smokes}{@render smoke(half * 0.55, -wall - roof * 0.9)}{/if}
    <path d="M{half * 0.38} {-wall - roof * 0.3}V{-wall - roof * 0.86}h9V{-wall - roof * 0.2}Z" fill={paint("#7b5146")} />
    <path d="M{-half} 0V{-wall}L0 {-wall - roof}L{half} {-wall}V0Z" fill={paint(colour)} />
    <path d="M0 0V{-wall - roof}L{half} {-wall}V0Z" fill="#10202e" opacity=".16" />
    <path d="M{-half} {-wall + 2}H{half}" stroke="#fff" stroke-width="1.6" opacity=".3" />
    {@render pane(-half * 0.68, -wall * 0.72, 9, 11, lampAt)}
    {@render pane(half * 0.68 - 9, -wall * 0.72, 9, 11, lampAt + 0.7)}
    {@render pane(-4.5, -wall - roof * 0.5, 9, 10, lampAt + 1.4)}
    <path d="M-4.5 0V-12.5Q0 -17 4.5 -12.5V0Z" fill="#3f2a26" />
    <circle cy="-9" r="2.5" fill="none" stroke="#6fa37b" stroke-width="1.5" />
    <path d="M{-half - 5} {-wall + 3}L0 {-wall - roof - 2}L{half + 5} {-wall + 3}" fill="none" stroke="var(--h1)" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" />
    <path d="M1 {-wall - roof}L{half + 5} {-wall + 5}" fill="none" stroke="var(--shade)" stroke-width="3" stroke-linecap="round" opacity=".55" />
  </g>
{/snippet}

{#snippet long({ x, y, width, wall, roof, colour, lampAt, smokes, scale = 1 }: House)}
  {@const half = width / 2}
  <g transform="translate({x} {y}) scale({scale})">
    {#if smokes}{@render smoke(-half * 0.4 + 5, -wall - roof - 11)}{/if}
    <path d="M{-half * 0.4} {-wall - roof * 0.7}V{-wall - roof - 9}h10V{-wall - roof * 0.7}Z" fill={paint("#7b5146")} />
    <path d="M{-half * 0.4 - 1} {-wall - roof - 9}h12" stroke="var(--h1)" stroke-width="4" stroke-linecap="round" />
    <rect x={-half} y={-wall} {width} height={wall} fill={paint(colour)} />
    <rect x={-half} y={-wall} {width} height="6" fill="#10202e" opacity=".2" />
    {@render pane(-half + 7, -wall + 9, 10, 10, lampAt)}
    {@render pane(-half + 22, -wall + 9, 10, 10, lampAt + 0.3)}
    {@render pane(half - 17, -wall + 9, 10, 10, lampAt + 1.1)}
    <rect x={half - 32} y="-15" width="9" height="15" fill="#3f2a26" />
    <path d="M{-half - 5} {-wall + 2}L{-half + 9} {-wall - roof}H{half - 9}L{half + 5} {-wall + 2}Z" fill="var(--h1)" stroke="var(--h1)" stroke-width="5" stroke-linejoin="round" />
    <path d="M{-half - 5} {-wall + 3}q{width * 0.13} 5 {width * 0.26} 0t{width * 0.27} 0t{width * 0.3} 0t{width * 0.31} 0" fill="none" stroke="var(--h4)" stroke-width="3.4" stroke-linecap="round" />
  </g>
{/snippet}

{#each UPHILL as house (house.x)}{@render long(house)}{/each}
{#each GABLES as house (house.x)}{@render gable(house)}{/each}

<!-- The church -->
<g transform="translate(884 366)">
  <rect x="8" y="-42" width="62" height="42" fill={paint("#efe2cc")} />
  <path d="M4 -40L16 -70H62L76 -40Z" fill="var(--h1)" stroke="var(--h1)" stroke-width="5" stroke-linejoin="round" />
  <path d="M4 -39q9 5 18 0t18 0t18 0t18 0" fill="none" stroke="var(--h4)" stroke-width="3.2" stroke-linecap="round" />
  {#each [22, 38, 54] as x (x)}<path class="pane" d="M{x} -10V-24Q{x + 4.5} -32 {x + 9} -24V-10Z" fill={lamp(16)} />{/each}
  <rect x="-20" y="-96" width="36" height="96" fill={paint("#f6ead6")} />
  <rect x="2" y="-96" width="14" height="96" fill="#10202e" opacity=".13" />
  <path class="pane" d="M-7 -58V-72Q-2 -81 3 -72V-58Z" fill={lamp(16.2)} />
  <circle cx="-2" cy="-88" r="6" fill="#fff3d6" /><path d="M-2 -92v4l3 2" fill="none" stroke="#4a2f28" stroke-width="1.3" stroke-linecap="round" />
  <path d="M-8 0V-22Q-2 -31 4 -22V0Z" fill="#5a372f" />
  <path d="M-24 -96L-2 -172L20 -96Z" fill={paint("#4c7a78")} />
  <path d="M-2 -172L20 -96H4Z" fill="#081c22" opacity=".25" />
  <path d="M-24 -95L-2 -172L-5 -128Q-8 -110 -13 -112Q-16 -101 -24 -95Z" fill="var(--h1)" />
  <path d="M-25 -95H21" stroke="var(--h1)" stroke-width="5" stroke-linecap="round" />
  <path d="M-2 -172V-188M-7 -182H3" stroke="#f2c766" stroke-width="2.4" stroke-linecap="round" />
</g>

{#each LONG as house (house.x)}{@render long(house)}{/each}

<!-- Lanterns and a garland over the square -->
{#each LAMPS as x (x)}
  <g transform="translate({x} 388)">
    <circle cy="-30" r="22" fill="url(#{glow})" class="halo" />
    <path d="M0 0V-24" stroke="#20323c" stroke-width="2.4" stroke-linecap="round" />
    <path class="pane" d="M-3.6 -24L-4.6 -33H4.6L3.6 -24Z" fill={isLit(15.4) ? "#ffe09a" : "#9fb3bd"} />
    <path d="M-6 -33L0 -38L6 -33Z" fill="var(--h1)" />
  </g>
{/each}

<!-- The great tree -->
<g transform="translate(806 402)">
  <ellipse cy="2" rx="92" ry="15" fill="url(#{glow})" class="halo" />
  <circle cy="-62" r="108" fill="url(#{glow})" class="halo" />
  <g transform="scale(1.36)">
    <path d="M-5 2V-14H5V2Z" fill="#5b4136" />
    <path d={TREE.body} fill="color-mix(in srgb, #1f6b4e, #0c3b33 calc(var(--n) * 60%))" />
    <path d={TREE.shade} fill="#04211f" opacity=".28" />
    <path d={TREE.snow} fill="var(--h1)" opacity=".5" />
    <path d={TREE.garlands} fill="none" stroke="#f2c766" stroke-width="1.8" opacity=".9" />
    {#each BULBS as colour, i (colour)}<path class="bulb" d={dots(i)} stroke={colour} style:animation-delay="{-i * 0.9}s" />{/each}
    {#each TREE.baubles as { x, y }, i (i)}<circle cx={x} cy={y + 3} r="3.7" fill={i % 2 ? "#d23b3f" : "#f2c766"} />{/each}
    <path transform="translate(0 -102)" d="M0 -12L2.9 -4L11.4 -3.7L4.7 1.5L7 9.7L0 5L-7 9.7L-4.7 1.5L-11.4 -3.7L-2.9 -4Z" fill="#ffe08a" />
  </g>
  <!-- Presents -->
  <g transform="translate(0 2)">
    <path d="M-36 -13h17v13h-17Z" fill="#c33a40" /><path d="M-29.500 -13h4v13h-4ZM-33 -17q6 -4 6 4q0 -8 6 -4" fill="#f6d58c" />
    <path d="M17 -10h14v10h-14Z" fill="#e8e0cf" /><path d="M22.500 -10h3v10h-3Z" fill="#2f7a5c" />
    <path d="M33 -16h12v16h-12Z" fill="#2f7a5c" /><path d="M37.500 -16h3v16h-3Z" fill="#f2c766" />
  </g>
</g>

<style>
  .pane {
    transition: fill 0.7s;
  }
  .halo {
    opacity: calc(var(--dusk) * 0.95);
  }
  .smoke {
    opacity: 0;
    animation: rise 6.4s linear infinite;
  }
  .bulb {
    stroke-width: 3.6;
    stroke-linecap: round;
    animation: twinkle 2.7s ease-in-out infinite alternate;
  }
  :global([data-resting]) :is(.smoke, .bulb) {
    animation-play-state: paused;
  }
  @keyframes rise {
    0% {
      transform: translate(0, 0) scale(0.35);
      opacity: 0;
    }
    14% {
      opacity: 0.5;
    }
    100% {
      transform: translate(15px, -34px) scale(1.7);
      opacity: 0;
    }
  }
  @keyframes twinkle {
    from {
      opacity: 0.35;
    }
    to {
      opacity: 1;
    }
  }
</style>
