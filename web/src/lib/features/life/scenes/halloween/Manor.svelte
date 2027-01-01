<script lang="ts">
  /** The crooked manor on its hill. A few of its windows are lit; behind the round one somebody stands, and then does not. */
  let { hour, glow, dim }: { hour: number; glow: string; /** How far dark clouds have come, 0 to 1: its candles are lit early. */ dim: number } = $props();

  interface Window {
    x: number;
    y: number;
    width: number;
    height: number;
    turn: number;
    /** The hour its candle is lit. */
    from: number;
  }
  /** Nobody has lit these for a hundred years. */
  const DARK = 99;
  const WINDOWS: Window[] = [
    { x: -66, y: -88, width: 13, height: 22, turn: -3, from: 17.4 },
    { x: -65, y: -44, width: 13, height: 22, turn: -2, from: DARK },
    { x: -30, y: -50, width: 14, height: 24, turn: -2, from: 16.2 },
    { x: 24, y: -52, width: 14, height: 24, turn: 2, from: DARK },
    { x: -24, y: -92, width: 12, height: 18, turn: -3, from: DARK },
    { x: 20, y: -96, width: 12, height: 18, turn: 3, from: 17 },
    { x: 62, y: -66, width: 13, height: 22, turn: 3, from: 15.6 },
    { x: 60, y: -28, width: 13, height: 20, turn: 2, from: DARK },
  ];
  const MORNING = 6.8;
  const isLit = (from: number) => from !== DARK && (hour >= from || hour < MORNING || dim * 2.6 > from - 15);
  const candle = (from: number) => (isLit(from) ? "#f6b04a" : "color-mix(in srgb, var(--roof), #a98fc4 calc(26% - var(--n) * 14%))");
</script>

{#snippet roof(d: string)}
  <!-- Snow on it is its own shape a little higher (--hw-snow). -->
  <path class="snow" {d} transform="translate(0 -6)" />
  <path {d} fill="var(--roof)" />
{/snippet}

<g transform="translate(908 328) scale(1.06)" style:--dim={dim * 0.6}>
  <circle cy="-60" r="150" fill="url(#{glow})" class="halo" />
  <path d="M30 -96L33 -138L29 -146H50L47 -138L49 -90Z" fill="color-mix(in srgb, var(--wall), var(--roof) 55%)" />

  <!-- Towers and the house -->
  <path d="M-82 6L-88 -116L-48 -120L-44 6Z" fill="var(--wall)" />
  <path d="M-58 6L-62 -119L-48 -120L-44 6Z" fill="var(--roof)" opacity=".35" />
  {@render roof("M-100 -110Q-78 -140 -84 -186Q-85 -200 -96 -204Q-82 -210 -76 -194Q-66 -150 -36 -118Q-68 -106 -100 -110Z")}
  <path d="M44 6L48 -92L84 -88L80 6Z" fill="var(--wall)" />
  <path d="M68 6L71 -90L84 -88L80 6Z" fill="var(--roof)" opacity=".35" />
  {@render roof("M36 -86Q56 -112 60 -148Q60 -160 70 -166Q72 -120 98 -84Q66 -76 36 -86Z")}
  <path d="M-48 6L-52 -72L48 -78L46 6Z" fill="color-mix(in srgb, var(--wall), #fff 6%)" />
  {@render roof("M-64 -66Q-44 -90 -42 -118L36 -124Q42 -94 62 -72Q0 -60 -64 -66Z")}
  <path d="M-16 -112L-18 -134L14 -136L16 -114Z" fill="var(--wall)" />
  {@render roof("M-28 -130Q-6 -146 -4 -172Q10 -148 26 -134Q0 -126 -28 -130Z")}
  <path d="M-88 -122q8 4 16 1t16 0M-56 -76q9 5 18 0t18 0t18 0t18 -1t18 0t18 -2M44 -92q8 4 16 0t16 0" fill="none" stroke="var(--wall)" stroke-width="1.800" stroke-linecap="round" opacity=".6" />
  <path d="M-4 -172V-186M-10 -182q6 -5 6 0q0 -5 6 0M70 -166V-178" stroke="var(--roof)" stroke-width="2.200" stroke-linecap="round" fill="none" />

  {#each WINDOWS as { x, y, width, height, turn, from } (`${x} ${y}`)}
    <g transform="translate({x} {y}) rotate({turn})">
      <path class="pane" d="M{-width / 2} 0V{-height * 0.6}Q0 {-height * 1.25} {width / 2} {-height * 0.6}V0Z" fill={candle(from)} stroke="var(--roof)" stroke-width="2.400" />
      <path d="M0 0V{-height * 0.9}M{-width / 2} {-height * 0.42}H{width / 2}" stroke="var(--roof)" stroke-width="1.500" />
      <path d="M{-width / 2 - 3} 1.500H{width / 2 + 3}" stroke="var(--roof)" stroke-width="3" stroke-linecap="round" />
    </g>
  {/each}

  <!-- The round window and who lives there -->
  <circle class="pane" cy="-122" cx="-1" r="8" fill={candle(18.7)} stroke="var(--roof)" stroke-width="2.400" />
  {#if isLit(18.7)}
    <path class="host" d="M-6.500 -114V-117Q-6 -120 -3 -120.500Q-4 -122 -3.500 -125Q-1 -128.500 1.500 -125Q2 -122 1 -120.500Q4 -120 4.500 -117V-114Q-1 -112.500 -6.500 -114Z" fill="#0d0716" />
  {/if}

  <!-- The door -->
  <path d="M-18 6V-28Q-1 -50 16 -28V6Z" fill="var(--roof)" />
  <path class="pane" d="M-13 6V-26Q-1 -42 11 -26V6Z" fill={isLit(16.6) ? "#e8792c" : "#a8542f"} />
  <path d="M-1 6V-34M-13 -14H11" stroke="var(--roof)" stroke-width="1.600" /><circle cx="5" cy="-9" r="1.600" fill="#ffe9a8" />
  <path d="M-26 6H24M-30 11H28" stroke="color-mix(in srgb, var(--path), var(--roof) 30%)" stroke-width="5" stroke-linecap="round" />
</g>

<style>
  .snow {
    fill: color-mix(in srgb, #fff, var(--h1) calc(8% + var(--n) * 50%));
    opacity: var(--hw-snow);
  }
  .pane {
    transition: fill 0.6s;
  }
  .halo {
    opacity: calc(max(var(--n), var(--dim)) * 0.5);
  }
  .host {
    animation: peek 53s linear infinite;
  }
  :global([data-resting]) .host {
    animation-play-state: paused;
  }
  @keyframes peek {
    0%,
    44%,
    58%,
    100% {
      opacity: 0;
    }
    47%,
    56% {
      opacity: 1;
    }
  }
</style>
